import type {JobProxyMttrDataset} from '../lib/alarm-mttr.ts';
import {compareJobProxyMttr,rankJobProxyMttr} from '../lib/alarm-mttr.ts';
import {applyOfflineJobDurationFilter,getJobDurationMaxSeconds} from '../lib/job-mttr-details.ts';
import {automaticMttrPeriods,restoreMttrPeriodSettings} from '../lib/mttr-periods.ts';
import type {MttrPeriod} from '../lib/mttr.ts';
import type {AlarmApi} from './alarm-upload.ts';

export type TicketRow={ticketId:string;jobId:string;assignee:string;date:string;seconds:number;createdAt:string;reportedAt:string;alarmCount:number};
export type TicketDataset=JobProxyMttrDataset & {source:'alarm-tickets';diagnostics:{noAlarms:number;outsideAllowlist:number;invalidTimeRows:number;missingALTickets:number}};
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
export const ticketRowsForDuration=(rows:TicketRow[])=>rows.map(r=>({...r,jobId:r.ticketId}));
export function ticketFilteredDataset(snapshot:TicketSnapshot):TicketDataset|null{
  return applyOfflineJobDurationFilter(snapshot.dataset,ticketRowsForDuration(snapshot.rows),snapshot.hours??null) as TicketDataset|null;
}
export function filterTicketRows(rows:TicketRow[],range:MttrPeriod,people:readonly string[]|null,hours?:number):TicketRow[]{
  const cap=getJobDurationMaxSeconds(hours),names=people===null?null:new Set(people);
  return rows.filter(r=>r.date>=range.from&&r.date<=range.to&&(!names||names.has(r.assignee))&&(cap===null||r.seconds<=cap));
}
export async function captureTicketSnapshot(api:AlarmApi,settings=readTicketSettings()):Promise<TicketSnapshot>{
  const dataset:TicketDataset=await api('/api/mttr/tickets');
  if(dataset.source!=='alarm-tickets')throw new Error('Ticket MTTR 数据无效 / Invalid ticket dataset.');
  const rows:TicketRow[]=[],seen=new Set<string>();
  let offset=0;
  do{
    const page=await api('/api/mttr/tickets/details',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({offset,limit:1000})});
    if(page.revision!==dataset.revision||page.total!==dataset.totalJobs||!Array.isArray(page.rows)||page.rows.length!==Math.min(1000,page.total-offset))throw new Error('Ticket 数据已变更，请刷新后导出。 / Ticket data changed. Refresh and export again.');
    for(const r of page.rows){
      if(!r.ticketId||seen.has(r.ticketId)||!Number.isFinite(r.seconds)||r.seconds<0)throw new Error('Ticket 明细无效 / Invalid ticket details.');
      seen.add(r.ticketId);rows.push(r);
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
    'Ticket ID':r.ticketId,'Job ID':r.jobId,[person]:r.assignee,
    [t('创建时间','Created at')]:r.createdAt,[t('报告时间','Reported at')]:r.reportedAt,
    [t('MTTR（秒）','MTTR (seconds)')]:r.seconds,[t('关联告警数','Linked alarms')]:r.alarmCount,
  }));
  return [
    {name:t('Ticket MTTR 对比','Ticket MTTR comparison'),rows:[report.baseline,report.current].map((p,i)=>({
      [t('周期','Period')]:i?t('对比期','Comparison'):t('基准期','Baseline'),From:p.from,To:p.to,
      [t('人员范围','People')]:scope===null?t('全部入选人员','All eligible people'):scope.join(', '),
      [t('Ticket 数','Tickets')]:p.count,[t('平均 MTTR（秒）','Mean MTTR (seconds)')]:p.meanSeconds??'',
      [t('提升率 (%)','Improvement (%)')]:i?report.reductionRate??'':'',
    }))},
    {name:t('Ticket 人员排行','Ticket personnel ranking'),rows:rankJobProxyMttr(data,baseline,current,scope).map(r=>({
      [person]:r.assignee,[t('基准期 MTTR（秒）','Baseline MTTR (seconds)')]:r.comparison.baseline.meanSeconds??'',
      [t('对比期 MTTR（秒）','Comparison MTTR (seconds)')]:r.comparison.current.meanSeconds??'',[t('提升率 (%)','Improvement (%)')]:r.comparison.reductionRate??'',
    }))},
    {name:t('Ticket 基准期明细','Ticket baseline details'),rows:details(baseline)},
    {name:t('Ticket 对比期明细','Ticket comparison details'),rows:details(current)},
    {name:t('Ticket 计算规则','Ticket calculation rules'),rows:[{[t('规则','Rule')]:t(
      '每条 Job 时长 = jb_report_date − jb_create_date。同一 tt_id 取最长有效时长；并列取创建时间最早、再按 jb_id 排序的记录。人员及分期日期取该记录的 AL 和创建日期。必须至少关联一条告警，且全部关联告警 ID 均在白名单，空告警 ID 使该 ticket 不合格。时间缺失、无效或为负的 Job 记录不计。最长记录 AL 为空的 ticket 不计。先选最长记录，再应用人员与时长上限。每期均值 = 有效 ticket 总时长 ÷ ticket 数。提升率 = (基准均值 − 对比均值) ÷ 基准均值 × 100%。',
      'Job duration = jb_report_date minus jb_create_date. Each tt_id uses its longest valid interval, breaking ties by earliest creation time, then jb_id. Use that row’s AL owner and creation date. At least one alarm must be linked, and every linked alarm ID must be allowlisted; blank alarm IDs disqualify the ticket. Skip Job rows with missing/invalid times or negative intervals. Exclude tickets whose winning row has no AL owner. Apply personnel and duration limits after choosing the longest row. Mean = total eligible ticket duration / ticket count. Improvement = (baseline mean − comparison mean) / baseline mean × 100%.'),
      [t('告警白名单','Alarm allowlist')]:snapshot.dataset?.allowlist.join(', ')??'',
      [t('AL 名单规则','AL policy')]:JSON.stringify(snapshot.dataset?.alPolicy??{}),
      [t('时长上限（小时）','Maximum hours')]:hours??t('关闭','Off'),
    }]},
  ];
}
