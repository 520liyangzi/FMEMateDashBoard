import {useEffect,useMemo,useRef,useState} from 'react';
import {Download,Printer,FolderArchive} from 'lucide-react';
import {compareJobProxyMttr,getJobDetailFocus,getJobProxyAssignees,rankJobProxyMttr,resolveJobProxyScope,type JobAlPolicy} from '../lib/alarm-mttr';
import {isValidMttrPeriod,previousMttrPeriod,type MttrPeriod} from '../lib/mttr';
import {automaticMttrPeriods} from '../lib/mttr-periods';
import {AssigneeScope} from './AlarmMttrPanel';
import JobAlPolicyPanel from './JobAlPolicyPanel';
import MttrImportQueue from './MttrImportQueue';
import useJobDurationLimit from './useJobDurationLimit';
import type {AlarmApi} from './alarm-upload';
import {captureTicketSnapshot,filterTicketRows,ticketEmptyMessage,hoursKey,readTicketSettings,settingsKey,ticketRowsForDuration,ticketSheets,type TicketDataset,type TicketRow,type TicketSettings,type TicketSnapshot} from './ticket-mttr';
import './ticket-mttr.css';

type Translate=(zh:string,en:string)=>string;
const duration=(seconds:number|null)=>seconds===null?'—':`${Math.floor(Math.round(seconds)/3600)}:${String(Math.floor(Math.round(seconds)/60)%60).padStart(2,'0')}:${String(Math.round(seconds)%60).padStart(2,'0')}`;
const json=(body:unknown):RequestInit=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const message=(error:unknown)=>error instanceof Error?error.message:String(error);

function TicketImports({data,t,api,onChange}:{data:TicketDataset|null;t:Translate;api:AlarmApi;onChange:(data:TicketDataset)=>void}){
  const [busy,setBusy]=useState(false),active=useRef(false);
  const [error,setError]=useState(''),[note,setNote]=useState('');
  const saved=data?.allowlist.join(',')??'';
  const [list,setList]=useState(saved),[reset,setReset]=useState({alarm:0,job:0});
  useEffect(()=>setList(saved),[saved]);
  const begin=()=>{if(active.current)return false;active.current=true;setBusy(true);setError('');setNote('');return true};
  const finish=()=>{active.current=false;setBusy(false)};
  // Reuse resumable multi-file uploads, with this tab's separate ledgers and sessions.
  const uploadApi=useMemo<AlarmApi>(()=>(url,options)=>api(url.replace('/api/mttr/alarms','/api/mttr/tickets'),options),[api]);
  async function action(url:string,options:RequestInit){
    if(!begin())return;
    try{const next:TicketDataset=await api(url,options);if(next.source!=='alarm-tickets')throw new Error('Invalid Job response');onChange(next);setNote(t('已保存并重新统计。','Saved and recalculated.'));return next.alPolicy}
    catch(e){setError(message(e));throw e}finally{finish()}
  }
  async function clear(source:'alarm'|'job'){
    if(!window.confirm(source==='alarm'?t('清空此页签已导入的全部告警？','Clear all imported alarms in this tab?'):t('清空此页签已导入的全部 Job 文件？','Clear all imported Job files in this tab?')))return;
    try{await action('/api/mttr/tickets/'+(source==='alarm'?'imported-alarms':'imported-jobs'),{method:'DELETE'});setReset(p=>({...p,[source]:p[source]+1}))}catch{}
  }
  return <>
    <details className="alarm-editor screen-only" open={!data?.storedRows||!data?.mappedJobs}>
      <summary>{t('导入 Job 告警与 Job 文件','Import Job alarms and Job files')}</summary>
      <p className="alarm-note">{t('本页需导入包含 Job 关联和 Job 时间的原始文件。每个文件读取第一张工作表，第 1 行为表头。请导入 Job 的完整告警记录，以便核对全部告警。','Import source files containing Job links and Job timestamps. Read the first worksheet with row 1 as headers. Include complete alarm records for each Job so every linked alarm can be checked.')}</p>
      <div className="job-import-sources">
        <section><h3>{t('告警及白名单','Alarms and allowlist')}</h3>
          <label className="alarm-label">{t('告警 ID 白名单（逗号分隔）','Alarm ID allowlist (comma-separated)')}<input value={list} disabled={busy} onChange={e=>setList(e.target.value)} placeholder="26540,26564,26568"/></label>
          <button className="btn" disabled={busy||list===saved} onClick={()=>void action('/api/mttr/tickets/allowlist',json({allowlist:list})).catch(()=>{})}>{t('保存白名单并重新统计','Save allowlist and recalculate')}</button>
          <p className="alarm-note">{t('A 列 Alarm SN 去重，AE 列为 jobid，B 列为告警 ID。关联告警中至少一个 ID 命中白名单，即满足告警条件；其他白名单外或空 ID 告警不影响该 Job。','Deduplicate by Alarm SN (A). Job ID is AE and alarm ID is B. A Job meets the alarm condition when at least one linked alarm ID is allowlisted. Other non-allowlisted or blank IDs do not disqualify it.')}</p>
          <MttrImportQueue key={'alarm'+reset.alarm} source="alarm" api={uploadApi} t={t} allowlist={list} disabled={busy} canImport={!!list.trim()} begin={begin} finish={finish} onDatasetChange={d=>onChange(d as TicketDataset)}/>
          <button className="text-button" disabled={busy||!data?.storedRows} onClick={()=>clear('alarm')}>{t('清空已导入告警','Clear imported alarms')}</button>
        </section>
        <section><h3>{t('Job 时间与人员','Job times and people')}</h3>
          <p className="alarm-note">{t('C 列 jb_id 去重，G 列创建时间，H 列报告时间，AL 列人员。每个 jb_id 单独计算，同一 jb_id 以最后导入记录为准。','C is jb_id for deduplication, G creation time, H report time and AL the person. Calculate each jb_id separately; the last imported row wins for duplicate jb_id values.')}</p>
          <p className="alarm-note">{t('支持 2026/10/1 8:26 或 2026/11/1  1:02:33 等格式。jb_report_date 为空的 Job 会自动排除出 MTTR 计算。','Formats such as 2026/10/1 8:26 and 2026/11/1  1:02:33 are supported. Jobs with blank jb_report_date are automatically excluded from MTTR calculations.')}</p>
          <MttrImportQueue key={'job'+reset.job} source="job" api={uploadApi} t={t} allowlist="" disabled={busy} canImport begin={begin} finish={finish} onDatasetChange={d=>onChange(d as TicketDataset)}/>
          <button className="text-button" disabled={busy||!data?.mappedJobs} onClick={()=>clear('job')}>{t('清空已导入的 Job 文件','Clear imported Job files')}</button>
        </section>
      </div>
      {error&&<p role="alert" className="error-text">{error}</p>}{note&&<p role="status">{note}</p>}
    </details>
    <JobAlPolicyPanel data={data} t={t} disabled={busy} onSave={async(p:JobAlPolicy)=>{const saved=await action('/api/mttr/tickets/al-policy',json(p));if(!saved)throw new Error(t('请等待操作完成。','Wait for the current operation.'));return saved}}/>
    {(data?.lastImport||data?.lastJobImport)&&<details className="alarm-summary"><summary>{t('最近导入结果','Latest import results')}</summary>{[data.lastImport,data.lastJobImport].map((r,i)=>r&&<p key={i}>{r.filename} · {t(`读取 ${r.sourceRows} 行，保存或更新 ${r.validRows} 行，缺少关联 ID ${r.missingJobIds} 行。`,`Read ${r.sourceRows} rows, saved or updated ${r.validRows} rows, missing link IDs in ${r.missingJobIds} rows.`)}</p>)}</details>}
  </>;
}

function TicketDiagnostics({data,t}:{data:TicketDataset;t:Translate}){
  const d=data.diagnostics;
  const checks:[string,number|undefined][]=[
    [t('已导入 Job 数','Imported Jobs'),d.importedJobs],
    [t('已关联告警的 Job','Jobs linked to alarms'),d.matchedAlarmJobs],
    [t('未关联告警的 Job','Jobs without linked alarms'),d.noAlarms],
    [t('已关联告警但未命中白名单的 Job','Jobs with linked alarms but no allowlist match'),d.outsideAllowlist],
    [t('报告时间为空的 Job（已排除）','Jobs with blank report time (excluded)'),d.missingReportRows],
    [t('创建时间为空的 Job（已排除）','Jobs with blank creation time (excluded)'),d.missingCreateRows],
    [t('时间格式无效的 Job（已排除）','Jobs with invalid time format (excluded)'),d.invalidDateRows],
    [t('报告早于创建的 Job（已排除）','Jobs reported before creation (excluded)'),d.negativeDurationRows],
    [t('旧导入中尚未区分原因的时间异常 Job','Older imports with unclassified time issues'),d.unknownTimeRows??(d.missingReportRows===undefined?d.invalidTimeRows:0)],
  ];
  return <details className="ticket-rules ticket-diagnostics" open={data.totalJobs===0}>
    <summary>{t('关联与时间核对','Link and time checks')}</summary>
    <p className="alarm-note">{t('以下统计覆盖全部已导入日期。报告时间为空的 Job 不参与 MTTR 均值和有效 Job 数计算。各核对项可能重叠。','These checks cover all imported dates. Jobs with blank report times are excluded from MTTR means and eligible Job counts. Check categories may overlap.')}</p>
    <table><thead><tr><th>{t('核对项','Check')}</th><th>{t('数量','Count')}</th></tr></thead><tbody>{checks.filter(([,value])=>value!==undefined).map(([label,value])=><tr key={label}><td>{label}</td><td>{value!.toLocaleString('en-US')}</td></tr>)}</tbody></table>
    {(d.unknownTimeRows??(d.missingReportRows===undefined?d.invalidTimeRows:0))>0&&<p className="alarm-note">{t('旧导入未保存时间异常的具体原因。重新导入原 Job 文件后，可分别查看空报告时间和格式无效的数量。','Older imports did not retain time-issue reasons. Reimport the original Job files to distinguish blank report times from invalid formats.')}</p>}
    {(d.jobIdSamples||d.alarmJobSamples)&&<div className="ticket-id-samples">
      <p>{t('Job C 列 jb_id 示例','Job column C jb_id samples')} · {d.jobIdSamples?.join(', ')||t('无','None')}</p>
      <p>{t('告警 AE 列 jobid 示例','Alarm column AE jobid samples')} · {d.alarmJobSamples?.join(', ')||t('无','None')}</p>
      <p className="alarm-note">{t('两组是各文件中的独立示例，用于核对 ID 格式。关联要求同一 Job 在两边的完整 ID 相同。','These are independent samples from each source for checking ID formats. Linking requires the full ID of the same Job to match in both sources.')}</p>
    </div>}
  </details>;
}

function TicketDetailPeriod({data,range,people,hours,offline,t,api,title}:{data:TicketDataset;range:MttrPeriod;people:string[]|null;hours?:number;offline?:TicketSnapshot;t:Translate;api:AlarmApi;title:string}){
  const [page,setPage]=useState(0),[result,setResult]=useState<{key:string;rows:TicketRow[];total:number;error?:string}|null>(null);
  const scope=JSON.stringify([data.revision,range,people,hours]),[previous,setPrevious]=useState(scope);
  if(previous!==scope){setPrevious(scope);setPage(0)}
  const key=JSON.stringify([scope,page]);
  useEffect(()=>{
    let active=true;const controller=new AbortController();
    async function load(){
      try{
        let response;
        if(offline){const rows=filterTicketRows(offline.rows,range,people,hours);response={rows:rows.slice(page*20,page*20+20),total:rows.length,revision:data.revision}}
        else response=await api('/api/mttr/tickets/details',{...json({start:range.from,end:range.to,assignees:people,maxDurationHours:hours,offset:page*20,limit:20}),signal:controller.signal});
        if(response.revision!==data.revision)throw new Error(t('数据已更新，请刷新页面。','Data changed. Refresh this page.'));
        if(active)setResult({key,rows:response.rows,total:response.total});
      }catch(e){if(active)setResult({key,rows:[],total:0,error:message(e)})}
    }
    void load();return()=>{active=false;controller.abort()};
  },[key,api,offline]);
  const current=result?.key===key?result:null;
  return <section className="ticket-detail-period"><h4>{title}</h4><p>{range.from} — {range.to}</p>
    {!current?<p role="status">{t('正在读取明细…','Loading details…')}</p>:current.error?<p role="alert" className="error-text">{current.error}</p>:<>
      <p>{t(`共 ${current.total} 个 Job，当前第 ${page+1} 页。`,`Total ${current.total} Jobs, page ${page+1}.`)}</p>
      <div className="table-wrap"><table><thead><tr><th>Job ID</th><th>{t('创建 / 报告时间','Created / reported')}</th><th>MTTR</th></tr></thead><tbody>{current.rows.map(r=><tr key={r.jobId}><td>{r.jobId}<small>{r.assignee}</small></td><td>{r.createdAt.replace('T',' ')}<small>{r.reportedAt.replace('T',' ')}</small></td><td>{duration(r.seconds)}</td></tr>)}</tbody></table></div>
      {!current.total&&<p>{t('此期没有有效 Job。','No eligible Jobs in this period.')}</p>}
      <div className="pagination screen-only"><button className="btn" disabled={!page} onClick={()=>setPage(v=>v-1)}>{t('上一页','Previous')}</button><button className="btn" disabled={(page+1)*20>=current.total} onClick={()=>setPage(v=>v+1)}>{t('下一页','Next')}</button></div>
    </>}
  </section>;
}

type Props={lang:'zh'|'en';api:AlarmApi;offline?:TicketSnapshot|null;readOnly:boolean;onOffline:()=>void;onSettings:(settings:TicketSettings)=>void;workbook:(name:string,sheets:ReturnType<typeof ticketSheets>)=>Promise<void>};
export default function TicketMttrPage({lang,api,offline,readOnly,onOffline,onSettings,workbook}:Props){
  const t:Translate=(zh,en)=>lang==='zh'?zh:en;
  const [settings,setSettings]=useState<TicketSettings>(()=>offline??readTicketSettings());
  const [base,setBase]=useState<TicketDataset|null>(offline?.dataset??null),[loading,setLoading]=useState(!readOnly),[error,setError]=useState(''),[exporting,setExporting]=useState(false);
  const offlineLimit=useMemo(()=>readOnly?{jobMttrRows:ticketRowsForDuration(offline?.rows??[]),jobMaxDurationHours:offline?.hours}:undefined,[readOnly,offline]);
  const limit=useJobDurationLimit(base,offlineLimit,api,hoursKey,'/api/mttr/tickets');
  const data=limit.data as TicketDataset|null;
  const {baseline,current}=settings;
  const people=resolveJobProxyScope(data,settings.people,baseline,current);
  const focus=getJobDetailFocus(data,baseline,current,people,settings.focus);
  const report=compareJobProxyMttr(data,baseline,current,people),ranking=rankJobProxyMttr(data,baseline,current,people);
  const valid=isValidMttrPeriod(baseline)&&isValidMttrPeriod(current);
  const names=getJobProxyAssignees(data,baseline,current);
  const [enabled,setEnabled]=useState(limit.hours!==undefined),[draft,setDraft]=useState(String(limit.hours??10));
  const draftHours=Number(draft),validHours=draft.trim()!==''&&draftHours>0&&Number.isFinite(draftHours*3600);
  useEffect(()=>{
    const saved={...settings,focus:limit.pending?settings.focus:focus.person,hours:limit.hours};onSettings(saved);
    if(!readOnly)try{localStorage.setItem(settingsKey,JSON.stringify(saved))}catch{}
  },[settings,JSON.stringify(people),focus.person,limit.hours,readOnly]);
  useEffect(()=>{
    if(readOnly)return;
    const ctrl=new AbortController();let active=true;
    api('/api/mttr/tickets',{signal:ctrl.signal}).then(d=>{if(active){setBase(d);setLoading(false)}}).catch(e=>{if(active){setError(message(e));setLoading(false)}});
    return()=>{active=false;ctrl.abort()};
  },[api,readOnly]);
  function accept(d:TicketDataset){setBase(d);setSettings(s=>({...s,people:null,focus:null}));setError('')}
  function setPeriod(key:'baseline'|'current',value:MttrPeriod){setSettings(s=>({...s,[key]:value}))}
  const period=(label:string,key:'baseline'|'current')=><fieldset><legend>{label}</legend><div>{(['from','to'] as const).map(side=><label key={side}>{side==='from'?t('开始日期','Start date'):t('结束日期','End date')}<input type="date" aria-label={`${label} ${side}`} value={settings[key][side]} onChange={e=>setPeriod(key,{...settings[key],[side]:e.target.value})}/></label>)}</div></fieldset>;
  function quick(days:number){
    if(!base?.latestDate)return;
    const end=data?.latestDate??base.latestDate,start=new Date(end+'T00:00:00Z');start.setUTCDate(start.getUTCDate()-days+1);
    const current={from:start.toISOString().slice(0,10),to:end},baseline=previousMttrPeriod(current);
    if(baseline)setSettings(s=>({...s,baseline,current}));
  }
  async function exportExcel(person?:string|null){
    setExporting(true);setError('');
    try{
      const options={baseline,current,people,focus:focus.person,hours:limit.hours};
      const snapshot=readOnly?{...offline!,...options}:await captureTicketSnapshot(api,options);
      await workbook(`FMEMate_Job_Report_MTTR_${baseline.from}_${current.to}_${lang}`,ticketSheets(snapshot,lang,person));
    }catch(e){setError(message(e))}finally{setExporting(false)}
  }
  const cards=(r:typeof report)=><div className="alarm-metrics">{[r.baseline,r.current].map((p,i)=><article key={i}><h3>{i?t('对比期 MTTR','Comparison MTTR'):t('基准期 MTTR','Baseline MTTR')}</h3><small>{p.from} — {p.to}</small><strong>{duration(p.meanSeconds)}</strong><small>{t('时:分:秒','h:mm:ss')} · {p.count} Jobs</small></article>)}<article><h3>{t('MTTR 提升率','MTTR improvement')}</h3><strong>{r.reductionRate===null?'—':`${r.reductionRate.toFixed(1)}%`}</strong><small>{r.reductionRate===null?t('两期需有有效 Job，且基准期均值大于零。','Both periods need eligible Jobs and a positive baseline mean.'):t('正值表示平均时长缩短。','A positive rate means a shorter mean duration.')}</small></article></div>;
  return <section className="card alarm-mttr ticket-mttr" aria-label={t('Job MTTR（报告时间）','Job MTTR (report time)')}>
    <div className="ticket-actions screen-only">
      {!readOnly&&<button className="btn" disabled={loading||exporting||limit.pending||!!limit.error} onClick={onOffline}><FolderArchive size={16}/>{t('离线报表','Offline report')}</button>}
      <button className="btn" disabled={!data||!valid||exporting||limit.pending||!!limit.error} onClick={()=>exportExcel()}><Download size={16}/>{exporting?t('正在导出…','Exporting…'):t('导出 Job 报表','Export Job report')}</button>
      <button className="btn" onClick={()=>window.print()}><Printer size={16}/>{t('打印 / 保存 PDF','Print / Save PDF')}</button>
    </div>
    {loading?<p role="status">{t('正在加载 Job 数据…','Loading Job data…')}</p>:readOnly?<JobAlPolicyPanel data={base} t={t}/>:<TicketImports data={base} t={t} api={api} onChange={accept}/>}
    {base?.needsAlarmReimport&&<p className="alarm-warning">{t('计算关联已更新为 Job C 列 → 告警 AE 列，请在本页重新导入原告警和 Job 文件。','Linking now uses Job C → alarm AE. Reimport the original alarm and Job files in this tab.')}</p>}
    {error&&<p className="error-text" role="alert">{error}</p>}
    <div className="alarm-periods">{period(t('基准期','Baseline period'),'baseline')}{period(t('对比期','Comparison period'),'current')}</div>
    {!!data?.totalJobs&&<p className="ticket-date-coverage">{t(`名单及时长筛选后的有效创建日期为 ${data.earliestDate} 至 ${data.latestDate}，共 ${data.totalJobs} 个 Job。`,`Eligible creation dates after personnel-list and duration filters span ${data.earliestDate} to ${data.latestDate}, with ${data.totalJobs} Jobs.`)}</p>}
    <div className="alarm-presets screen-only">{[3,7].map(n=><button key={n} className="btn" disabled={!base?.latestDate} onClick={()=>quick(n)}>{t(`最新 ${n} 天 vs 前 ${n} 天`,`Latest ${n} days vs prior ${n}`)}</button>)}<button className="btn" onClick={()=>setSettings(s=>({...s,...automaticMttrPeriods()}))}>{t('按今天对比近 7 天','Last 7 days through today')}</button></div>
    <section className="job-duration-limit"><h3>{t('Job 时长筛选','Job duration filter')}</h3>
      <p className="alarm-note">{t('按每个 Job 的报告时间减去创建时间计算耗时，超过上限的 Job 排除，等于上限时保留。','For each Job, subtract creation time from report time. Exclude Jobs above the cap; retain Jobs exactly at the cap.')}</p>
      <form className="job-duration-form screen-only" onSubmit={e=>{e.preventDefault();if(enabled&&validHours)limit.setHours(draftHours)}}>
        <label><input type="checkbox" checked={enabled} onChange={e=>{setEnabled(e.target.checked);if(!e.target.checked)limit.setHours(undefined)}}/>{t('启用 MTTR 时长上限','Enable MTTR duration limit')}</label>
        {enabled&&<><label>{t('上限（小时）','Maximum hours')}<input type="number" min="0" step="any" value={draft} onChange={e=>setDraft(e.target.value)}/></label><button className="btn" disabled={!validHours||limit.hours===draftHours}>{t('应用上限','Apply limit')}</button></>}
      </form>
      <p>{limit.hours===undefined?t('当前未限制时长。','No duration limit is applied.'):t(`当前上限 ${limit.hours} 小时。所有日期超时排除 ${data?.durationFilter?.excludedJobs??'…'} 个 Job。`,`Applied cap ${limit.hours} hours. Excluded ${data?.durationFilter?.excludedJobs??'…'} Jobs across all dates.`)}</p>
      {enabled&&(!validHours||draftHours!==limit.hours)&&<p className="alarm-note">{t('输入尚未应用，请填写正数并点击应用上限。','This entry has not been applied. Enter a positive value and apply the limit.')}</p>}
    </section>
    {limit.pending?<p role="status">{t('正在重新统计…','Recalculating…')}</p>:limit.error?<p role="alert">{limit.error} <button className="btn" onClick={limit.retry}>{t('重试','Retry')}</button></p>:<>
      <AssigneeScope legacy={false} t={t} names={names} emptyNote={t('当前两期没有符合条件的 AL 人员。','No eligible AL people in these periods.')} validDates={valid} selected={people} onChange={people=>setSettings(s=>({...s,people,focus:null}))}/>
      <p>{t('统计人员','Reporting people')} · {people===null?t('全部入选 AL 人员','All eligible AL people'):people.join(', ')||t('未选择人员','No people selected')}</p>
      {!valid&&<p role="alert">{t('请选择有效日期范围。','Choose valid date ranges.')}</p>}
      {cards(report)}
      {report.overlap&&<p className="alarm-warning">{t('两期有重叠，同一 Job 可能分别计入两期。','Periods overlap. A Job may appear in both periods.')}</p>}
      <details className="ticket-rules"><summary>{t('查看 / 隐藏计算规则','Show / hide calculation rules')}</summary>
        <ol>
          <li>{t('每个 jb_id 单独计算一次，MTTR = jb_report_date − jb_create_date。同一 jb_id 以最后导入记录为准。','Count each jb_id separately: MTTR = jb_report_date − jb_create_date. The last imported row wins for duplicate jb_id values.')}</li>
          <li>{t('Job C 列关联告警 AE 列。关联告警的 B 列 ID 中，只要至少一个命中白名单，该 Job 即满足告警条件。其他白名单外或空 ID 告警不影响结果；同一个 Job 只计一次。','Link Job C to alarm AE. Require at least one linked alarm ID in B to be allowlisted. Other non-allowlisted or blank IDs do not disqualify the Job. Count each Job only once.')}</li>
          <li>{t('人员取该 Job 的 AL 列，分期取 G 列创建日期，并应用人员筛选和可选的时长上限。','Use each Job’s AL person and G creation date, then apply personnel filters and the optional duration cap.')}</li>
          <li>{t('报告时间为空、时间无效、报告早于创建或 AL 为空的 Job 不参与统计；零耗时保留。','Exclude Jobs with blank report times, invalid times, report time before creation or blank AL. Zero durations are included.')}</li>
          <li>{t('平均 MTTR = 有效 Job 总时长 ÷ 有效 Job 数。提升率 =（基准均值 − 对比均值）÷ 基准均值 × 100%。','Mean MTTR = total eligible Job duration / eligible Job count. Improvement = (baseline mean − comparison mean) / baseline mean × 100%.')}</li>
        </ol><p>{t('已应用告警白名单','Applied alarm allowlist')} · {base?.allowlist.join(', ')||'—'}</p>
      </details>
      {base?.diagnostics&&<TicketDiagnostics data={base} t={t}/>}
      <section className="job-rank"><h3>{t('AL 人员 Job MTTR 提升率排行','Job MTTR improvement by AL person')}</h3><p className="alarm-note">{t('按提升率从高到低排列，点击姓名查看两期 Job 明细。仅一期有数据的人员列在最后。','Highest improvement first. Select a name for Job details in both periods. People with data in one period appear last.')}</p>
        <div className="job-rank-table"><table><thead><tr>{[t('人员','Person'),t('基准期 MTTR','Baseline MTTR'),t('对比期 MTTR','Comparison MTTR'),t('提升率','Improvement')].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{ranking.map(r=><tr key={r.assignee}><th><button className="job-rank-person" onClick={()=>{setSettings(s=>({...s,focus:r.assignee}));requestAnimationFrame(()=>document.getElementById('ticket-details')?.scrollIntoView({block:'start'}))}}>{r.assignee}</button></th><td>{duration(r.comparison.baseline.meanSeconds)}</td><td>{duration(r.comparison.current.meanSeconds)}</td><td>{r.comparison.reductionRate===null?'—':`${r.comparison.reductionRate.toFixed(1)}%`}</td></tr>)}</tbody></table></div>
        {!loading&&!ranking.length&&<p className="ticket-empty-reason" role="status">{ticketEmptyMessage(data,baseline,current,people,lang)}</p>}
      </section>
      <section id="ticket-details"><h3>{t('Job 明细','Job details')}</h3>
        <label className="ticket-person screen-only">{t('查看人员','View person')}<select value={focus.person??''} onChange={e=>setSettings(s=>({...s,focus:e.target.value||null}))}><option value="">{t('跟随当前报表范围','Follow report scope')}</option>{focus.availablePeople.map(n=><option key={n}>{n}</option>)}</select></label>
        <p>{focus.person??t('当前报表人员范围','Current report people')}</p>{cards(focus.comparison)}
        <button className="btn screen-only" disabled={!data||!valid||exporting} onClick={()=>exportExcel(focus.person)}>{t('导出当前明细','Export current details')}</button>
        <p className="alarm-note">{t('打印展示当前页；导出包含当前明细范围内的全部 Job。','Printing shows the current page. Export includes all Jobs in the detail scope.')}</p>
        {data&&valid&&<div className="job-detail-grid">{(['baseline','current'] as const).map(key=><TicketDetailPeriod key={key} data={data} range={settings[key]} people={focus.assignees} hours={limit.hours} offline={offline??undefined} t={t} api={api} title={key==='baseline'?t('基准期 Job','Baseline Jobs'):t('对比期 Job','Comparison Jobs')}/>)}</div>}
      </section>
    </>}
  </section>;
}
