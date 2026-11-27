import type {JobProxyMttrDataset} from '../lib/alarm-mttr.ts';
import {compareJobProxyMttr,rankJobProxyMttr} from '../lib/alarm-mttr.ts';
import {applyOfflineJobDurationFilter,getJobDurationMaxSeconds} from '../lib/job-mttr-details.ts';
import {automaticMttrPeriods,restoreMttrPeriodSettings} from '../lib/mttr-periods.ts';
import {isValidMttrPeriod,type MttrPeriod} from '../lib/mttr.ts';
import type {AlarmApi} from './alarm-upload.ts';

export type TicketRow={jobId:string;assignee:string;date:string;seconds:number;createdAt:string;reportedAt:string;alarmCount:number};
export type TicketDataset=JobProxyMttrDataset & {source:'alarm-tickets';calculationUnit?:'job';diagnostics:{noAlarms:number;outsideAllowlist:number;invalidTimeRows:number;missingALJobs:number;importedJobs?:number;matchedAlarmJobs?:number;missingReportRows?:number;missingCreateRows?:number;invalidDateRows?:number;negativeDurationRows?:number;unknownTimeRows?:number;jobIdSamples?:string[];alarmJobSamples?:string[]}};
export type TicketSettings={baseline:MttrPeriod;current:MttrPeriod;people:string[]|null;focus:string|null;hours?:number};
export type TicketSnapshot=TicketSettings & {dataset:TicketDataset|null;rows:TicketRow[]};
export const settingsKey='pulse-ticket-mttr-settings';
export const hoursKey='pulse-ticket-mttr-hours';

export function readTicketSettings():TicketSettings{
  const defaults={...automaticMttrPeriods(),people:null,focus:null};
  try{
    const saved=JSON.parse(localStorage.getItem(settingsKey)||'null');
    if(!saved)return defaults;
    const periods=restoreMttrPeriodSettings({version:2,dateMode:'manual',mttrBaseline:saved.baseline,mttrCurrent:saved.current});
    const h=Number(localStorage.getItem(hoursKey));
    return {baseline:periods.baseline,current:periods.current,people:Array.isArray(saved.people)&&saved.people.every((n:unknown)=>typeof n==='string')?saved.people:null,
      focus:typeof saved.focus==='string'?saved.focus:null,hours:h>0&&Number.isFinite(h*3600)?h:undefined};
  }catch{return defaults}
}
export const ticketRowsForDuration=(rows:TicketRow[])=>rows;
export function ticketFilteredDataset(snapshot:TicketSnapshot):TicketDataset|null{
  return applyOfflineJobDurationFilter(snapshot.dataset,ticketRowsForDuration(snapshot.rows),snapshot.hours??null) as TicketDataset|null;
}
export function filterTicketRows(rows:TicketRow[],range:MttrPeriod,people:readonly string[]|null,hours?:number):TicketRow[]{
  const cap=getJobDurationMaxSeconds(hours),names=people===null?null:new Set(people);
  return rows.filter(r=>r.date>=range.from&&r.date<=range.to&&(!names||names.has(r.assignee))&&(cap===null||r.seconds<=cap));
}
export async function captureTicketSnapshot(api:AlarmApi,settings=readTicketSettings()):Promise<TicketSnapshot>{
  const dataset:TicketDataset=await api('/api/mttr/tickets');
  if(dataset.source!=='alarm-tickets')throw new Error('Job MTTR 数据无效 / Invalid Job dataset.');
  const rows:TicketRow[]=[],seen=new Set<string>();
  let offset=0;
  do{
    const page=await api('/api/mttr/tickets/details',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({offset,limit:1000})});
    if(page.revision!==dataset.revision||page.total!==dataset.totalJobs||!Array.isArray(page.rows)||page.rows.length!==Math.min(1000,page.total-offset))throw new Error('Job 数据已变更，请刷新后导出。 / Job data changed. Refresh and export again.');
    for(const r of page.rows){
      if(!r.jobId||seen.has(r.jobId)||!Number.isFinite(r.seconds)||r.seconds<0)throw new Error('Job 明细无效 / Invalid Job details.');
      seen.add(r.jobId);rows.push(r);
    }
    offset=rows.length;
  }while(offset<dataset.totalJobs);
  // This also verifies the complete per-person/day population against the aggregates.
  applyOfflineJobDurationFilter(dataset,ticketRowsForDuration(rows),Number.MAX_SAFE_INTEGER);
  return {...settings,dataset,rows};
}
export function ticketSheets(snapshot:TicketSnapshot,lang:'zh'|'en',detailPerson?:string|null){
  const t=(zh:string,en:string)=>lang==='zh'?zh:en;
  const {baseline,current,people,hours}=snapshot;
  const data=ticketFilteredDataset(snapshot),scope=detailPerson?[detailPerson]:people;
  if(detailPerson&&people!==null&&!people.includes(detailPerson))throw new Error('人员不在报表范围内 / Person is outside the report scope.');
  const report=compareJobProxyMttr(data,baseline,current,scope);
  const person=t('AL 人员','AL person');
  const details=(range:MttrPeriod)=>filterTicketRows(snapshot.rows,range,scope,hours).map(r=>({
    'Job ID':r.jobId,[person]:r.assignee,
    [t('创建时间','Created at')]:r.createdAt,[t('报告时间','Reported at')]:r.reportedAt,
    [t('MTTR（秒）','MTTR (seconds)')]:r.seconds,[t('关联告警数','Linked alarms')]:r.alarmCount,
  }));
  return [
    {name:t('报告时间 MTTR 对比','Report-time MTTR comparison'),rows:[report.baseline,report.current].map((p,i)=>({
      [t('周期','Period')]:i?t('对比期','Comparison'):t('基准期','Baseline'),From:p.from,To:p.to,
      [t('人员范围','People')]:scope===null?t('全部入选人员','All eligible people'):scope.join(', '),
      [t('有效 Job 数','Eligible Jobs')]:p.count,[t('平均 MTTR（秒）','Mean MTTR (seconds)')]:p.meanSeconds??'',
      [t('提升率 (%)','Improvement (%)')]:i?report.reductionRate??'':'',
    }))},
    {name:t('报告时间人员排行','Report-time personnel ranking'),rows:rankJobProxyMttr(data,baseline,current,scope).map(r=>({
      [person]:r.assignee,[t('基准期 MTTR（秒）','Baseline MTTR (seconds)')]:r.comparison.baseline.meanSeconds??'',
      [t('对比期 MTTR（秒）','Comparison MTTR (seconds)')]:r.comparison.current.meanSeconds??'',[t('提升率 (%)','Improvement (%)')]:r.comparison.reductionRate??'',
    }))},
    {name:t('报告时间基准明细','Report-time baseline details'),rows:details(baseline)},
    {name:t('报告时间对比明细','Report-time comparison details'),rows:details(current)},
    {name:t('报告时间计算规则','Report-time calculation rules'),rows:[{[t('规则','Rule')]:t(
      '每个 jb_id 单独计算，MTTR = jb_report_date − jb_create_date。Job C 列关联告警 AE 列；关联告警 B 列 ID 中至少一个命中白名单即满足告警条件，其他白名单外或空 ID 告警不影响该 Job。多个告警命中时该 Job 仍只计一次。人员取该 Job 的 AL 列，分期取 G 列创建日期。报告时间为空、时间无效、负耗时或 AL 为空的 Job 排除。同一 jb_id 以最后导入记录为准。应用人员与可选时长上限后，每期平均 MTTR = 有效 Job 总时长 ÷ 有效 Job 数。提升率 = (基准均值 − 对比均值) ÷ 基准均值 × 100%。',
      'Calculate each jb_id separately: MTTR = jb_report_date minus jb_create_date. Link Job C to alarm AE. At least one linked alarm ID in B must be allowlisted; other non-allowlisted or blank IDs do not disqualify the Job. Multiple matching alarms still count as one Job. Use each Job’s AL person and G creation date. Exclude Jobs with blank report times, invalid times, negative intervals or blank AL. The last imported row wins for duplicate jb_id values. Apply personnel and optional duration filters. Mean MTTR = total eligible Job duration / eligible Job count. Improvement = (baseline mean − comparison mean) / baseline mean × 100%.'),
      [t('告警白名单','Alarm allowlist')]:snapshot.dataset?.allowlist.join(', ')??'',
      [t('AL 名单规则','AL policy')]:JSON.stringify(snapshot.dataset?.alPolicy??{}),
      [t('时长上限（小时）','Maximum hours')]:hours??t('关闭','Off'),
    }]},
  ];
}

/** Explain the actual empty stage using the same dataset and inclusive periods as the report. */
export function ticketEmptyMessage(data:TicketDataset|null,baseline:MttrPeriod,current:MttrPeriod,people:string[]|null,lang:'zh'|'en'):string{
  const t=(zh:string,en:string)=>lang==='zh'?zh:en;
  if(!isValidMttrPeriod(baseline)||!isValidMttrPeriod(current))return t('请先选择有效的基准期和对比期。','Choose valid baseline and comparison periods.');
  if(!data)return t('Job 数据尚未加载成功，请刷新后重试。','Job data has not loaded. Refresh and retry.');
  if(data.needsAlarmReimport)return t('请重新导入原告警文件以读取 AE 列 jobid；旧导入未保存此关联。','Reimport the original alarm files to read AE jobid; earlier imports did not retain this link.');
  if(!data.storedRows)return t('此页签尚无已导入的告警，请导入包含 AE 列 jobid 的告警文件。','No alarms have been imported in this tab. Import an alarm file with Job IDs in AE.');
  if(!data.mappedJobs)return t('此页签尚无已导入的 Job，请导入包含 C 列 jb_id、G/H 时间和 AL 人员的文件。','No Jobs have been imported in this tab. Import C jb_id, G/H timestamps and AL people.');
  if(!data.totalJobs){
    if(data.durationFilter?.excludedJobs)return t(`全部有效 Job 都超过 ${data.durationFilter.maxDurationHours} 小时上限。请调整或关闭时长上限。`,`All eligible Jobs exceed the ${data.durationFilter.maxDurationHours}-hour cap. Adjust or disable the limit.`);
    const d=data.diagnostics;
    if(d.matchedAlarmJobs===0)return t('Job 的 C 列 jb_id 与已导入告警的 AE 列 jobid 没有匹配项。请展开“关联与时间核对”检查两边的 ID 示例和导入文件。','No Job jb_id in column C matches an imported alarm jobid in AE. Expand “Link and time checks” to inspect ID samples and source files.');
    const reasons:string[]=[];
    if(d.noAlarms)reasons.push(t(`${d.noAlarms} 个 Job 未关联告警`,`${d.noAlarms} Jobs have no linked alarms`));
    if(d.outsideAllowlist)reasons.push(t(`${d.outsideAllowlist} 个 Job 已关联告警但没有任何 ID 命中白名单`,`${d.outsideAllowlist} Jobs have linked alarms but no allowlisted IDs`));
    if(d.invalidTimeRows)reasons.push(t(`${d.invalidTimeRows} 条 Job 因时间缺失或异常未参与计算`,`${d.invalidTimeRows} Jobs were excluded for missing or invalid times`));
    if(d.missingALJobs)reasons.push(t(`${d.missingALJobs} 个 Job 没有 AL 人员`,`${d.missingALJobs} Jobs have no AL person`));
    if(data.alDiagnostics?.filteredOutJobs)reasons.push(t(`${data.alDiagnostics.filteredOutJobs} 个 Job 被已保存的 AL 名单排除`,`${data.alDiagnostics.filteredOutJobs} Jobs were excluded by the saved AL list`));
    return t('所有日期均无有效 Job。','No eligible Jobs across any dates. ')+reasons.join(t('。','. '))+t('。请展开关联与时间核对。','. Expand the link and time checks.');
  }
  const all=compareJobProxyMttr(data,baseline,current,null);
  if(!all.baseline.count&&!all.current.count)return t(`当前两期未覆盖有效 Job。有效创建日期为 ${data.earliestDate} 至 ${data.latestDate}，共 ${data.totalJobs} 个 Job。请调整日期或点击“最新 7 天 vs 前 7 天”。`,`Neither period covers eligible Jobs. Eligible creation dates span ${data.earliestDate} to ${data.latestDate}, with ${data.totalJobs} Jobs. Adjust the dates or select “Latest 7 days vs prior 7”.`);
  return t('所选人员在当前两期没有有效 Job。请重新选择人员或切换为全部入选 AL 人员。','Selected people have no eligible Jobs in these periods. Change the selection or choose all eligible AL people.');
}
