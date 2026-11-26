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
import {captureTicketSnapshot,filterTicketRows,hoursKey,readTicketSettings,settingsKey,ticketRowsForDuration,ticketSheets,type TicketDataset,type TicketRow,type TicketSettings,type TicketSnapshot} from './ticket-mttr';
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
    try{const next:TicketDataset=await api(url,options);if(next.source!=='alarm-tickets')throw new Error('Invalid ticket response');onChange(next);setNote(t('已保存并重新统计。','Saved and recalculated.'));return next.alPolicy}
    catch(e){setError(message(e));throw e}finally{finish()}
  }
  async function clear(source:'alarm'|'job'){
    if(!window.confirm(source==='alarm'?t('清空此页签已导入的全部告警？','Clear all imported alarms in this tab?'):t('清空此页签已导入的全部 Job 文件？','Clear all imported Job files in this tab?')))return;
    try{await action('/api/mttr/tickets/'+(source==='alarm'?'imported-alarms':'imported-jobs'),{method:'DELETE'});setReset(p=>({...p,[source]:p[source]+1}))}catch{}
  }
  return <>
    <details className="alarm-editor screen-only" open={!data?.storedRows||!data?.mappedJobs}>
      <summary>{t('导入 Ticket 告警与 Job 文件','Import ticket alarms and Job files')}</summary>
      <p className="alarm-note">{t('本页需导入包含 ticket 关联和 Job 时间的原始文件。每个文件读取第一张工作表，第 1 行为表头。请导入 ticket 的完整告警记录，以便核对全部告警。','Import source files containing ticket links and Job timestamps. Read the first worksheet with row 1 as headers. Include complete alarm records for each ticket so every linked alarm can be checked.')}</p>
      <div className="job-import-sources">
        <section><h3>{t('告警及白名单','Alarms and allowlist')}</h3>
          <label className="alarm-label">{t('告警 ID 白名单（逗号分隔）','Alarm ID allowlist (comma-separated)')}<input value={list} disabled={busy} onChange={e=>setList(e.target.value)} placeholder="26540,26564,26568"/></label>
          <button className="btn" disabled={busy||list===saved} onClick={()=>void action('/api/mttr/tickets/allowlist',json({allowlist:list})).catch(()=>{})}>{t('保存白名单并重新统计','Save allowlist and recalculate')}</button>
          <p className="alarm-note">{t('A 列 Alarm SN 去重，AD 列为 ticket ID，B 列为告警 ID。所有告警都参与白名单核对，包括未清除告警；空告警 ID 会使对应 ticket 不合格。','Deduplicate by Alarm SN (A). Ticket ID is AD and alarm ID is B. Check all alarms, including uncleared ones. A blank alarm ID disqualifies its ticket.')}</p>
          <MttrImportQueue key={'alarm'+reset.alarm} source="alarm" api={uploadApi} t={t} allowlist={list} disabled={busy} canImport={!!list.trim()} begin={begin} finish={finish} onDatasetChange={d=>onChange(d as TicketDataset)}/>
          <button className="text-button" disabled={busy||!data?.storedRows} onClick={()=>clear('alarm')}>{t('清空已导入告警','Clear imported alarms')}</button>
        </section>
        <section><h3>{t('Job 时间与人员','Job times and people')}</h3>
          <p className="alarm-note">{t('B 列 tt_id，C 列 jb_id 去重，G 列创建时间，H 列报告时间，AL 列人员。同一 jb_id 以最后导入记录为准；同一 tt_id 的多条 Job 用于选出最长耗时。','B is tt_id, C is jb_id for deduplication, G creation time, H report time and AL the person. The last imported row wins for each jb_id; all Jobs for a tt_id are compared to select the longest interval.')}</p>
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
      <p>{t(`共 ${current.total} 个 ticket，当前第 ${page+1} 页。`,`Total ${current.total} tickets, page ${page+1}.`)}</p>
      <div className="table-wrap"><table><thead><tr><th>Ticket / Job ID</th><th>{t('创建 / 报告时间','Created / reported')}</th><th>MTTR</th></tr></thead><tbody>{current.rows.map(r=><tr key={r.ticketId}><td>{r.ticketId}<small>{r.jobId} · {r.assignee}</small></td><td>{r.createdAt.replace('T',' ')}<small>{r.reportedAt.replace('T',' ')}</small></td><td>{duration(r.seconds)}</td></tr>)}</tbody></table></div>
      {!current.total&&<p>{t('此期没有有效 ticket。','No eligible tickets in this period.')}</p>}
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
    const end=base.latestDate,start=new Date(end+'T00:00:00Z');start.setUTCDate(start.getUTCDate()-days+1);
    const current={from:start.toISOString().slice(0,10),to:end},baseline=previousMttrPeriod(current);
    if(baseline)setSettings(s=>({...s,baseline,current}));
  }
  async function exportExcel(person?:string|null){
    setExporting(true);setError('');
    try{
      const options={baseline,current,people,focus:focus.person,hours:limit.hours};
      const snapshot=readOnly?{...offline!,...options}:await captureTicketSnapshot(api,options);
      await workbook(`FMEMate_Ticket_MTTR_${baseline.from}_${current.to}_${lang}`,ticketSheets(snapshot,lang,person));
    }catch(e){setError(message(e))}finally{setExporting(false)}
  }
  const cards=(r:typeof report)=><div className="alarm-metrics">{[r.baseline,r.current].map((p,i)=><article key={i}><h3>{i?t('对比期 MTTR','Comparison MTTR'):t('基准期 MTTR','Baseline MTTR')}</h3><small>{p.from} — {p.to}</small><strong>{duration(p.meanSeconds)}</strong><small>{t('时:分:秒','h:mm:ss')} · {p.count} tickets</small></article>)}<article><h3>{t('MTTR 提升率','MTTR improvement')}</h3><strong>{r.reductionRate===null?'—':`${r.reductionRate.toFixed(1)}%`}</strong><small>{r.reductionRate===null?t('两期需有有效 ticket，且基准期均值大于零。','Both periods need eligible tickets and a positive baseline mean.'):t('正值表示平均时长缩短。','A positive rate means a shorter mean duration.')}</small></article></div>;
  return <section className="card alarm-mttr ticket-mttr" aria-label={t('Ticket MTTR（Job 时间）','Ticket MTTR (Job times)')}>
    <div className="ticket-actions screen-only">
      {!readOnly&&<button className="btn" disabled={loading||exporting||limit.pending||!!limit.error} onClick={onOffline}><FolderArchive size={16}/>{t('离线报表','Offline report')}</button>}
      <button className="btn" disabled={!data||!valid||exporting||limit.pending||!!limit.error} onClick={()=>exportExcel()}><Download size={16}/>{exporting?t('正在导出…','Exporting…'):t('导出 Ticket 报表','Export ticket report')}</button>
      <button className="btn" onClick={()=>window.print()}><Printer size={16}/>{t('打印 / 保存 PDF','Print / Save PDF')}</button>
    </div>
    {loading?<p role="status">{t('正在加载 Ticket 数据…','Loading ticket data…')}</p>:readOnly?<JobAlPolicyPanel data={base} t={t}/>:<TicketImports data={base} t={t} api={api} onChange={accept}/>}
    {error&&<p className="error-text" role="alert">{error}</p>}
    <div className="alarm-periods">{period(t('基准期','Baseline period'),'baseline')}{period(t('对比期','Comparison period'),'current')}</div>
    <div className="alarm-presets screen-only">{[3,7].map(n=><button key={n} className="btn" disabled={!base?.latestDate} onClick={()=>quick(n)}>{t(`最新 ${n} 天 vs 前 ${n} 天`,`Latest ${n} days vs prior ${n}`)}</button>)}<button className="btn" onClick={()=>setSettings(s=>({...s,...automaticMttrPeriods()}))}>{t('按今天对比近 7 天','Last 7 days through today')}</button></div>
    <section className="job-duration-limit"><h3>{t('Ticket 时长筛选','Ticket duration filter')}</h3>
      <p className="alarm-note">{t('先取同一 ticket 的最长 Job 耗时，再剔除超过上限的整个 ticket；等于上限时保留。','First select each ticket’s longest Job interval, then exclude the whole ticket if it exceeds the cap. Equality is included.')}</p>
      <form className="job-duration-form screen-only" onSubmit={e=>{e.preventDefault();if(enabled&&validHours)limit.setHours(draftHours)}}>
        <label><input type="checkbox" checked={enabled} onChange={e=>{setEnabled(e.target.checked);if(!e.target.checked)limit.setHours(undefined)}}/>{t('启用 MTTR 时长上限','Enable MTTR duration limit')}</label>
        {enabled&&<><label>{t('上限（小时）','Maximum hours')}<input type="number" min="0" step="any" value={draft} onChange={e=>setDraft(e.target.value)}/></label><button className="btn" disabled={!validHours||limit.hours===draftHours}>{t('应用上限','Apply limit')}</button></>}
      </form>
      <p>{limit.hours===undefined?t('当前未限制时长。','No duration limit is applied.'):t(`当前上限 ${limit.hours} 小时。所有日期超时排除 ${data?.durationFilter?.excludedJobs??'…'} 个 ticket。`,`Applied cap ${limit.hours} hours. Excluded ${data?.durationFilter?.excludedJobs??'…'} tickets across all dates.`)}</p>
      {enabled&&(!validHours||draftHours!==limit.hours)&&<p className="alarm-note">{t('输入尚未应用，请填写正数并点击应用上限。','This entry has not been applied. Enter a positive value and apply the limit.')}</p>}
    </section>
    {limit.pending?<p role="status">{t('正在重新统计…','Recalculating…')}</p>:limit.error?<p role="alert">{limit.error} <button className="btn" onClick={limit.retry}>{t('重试','Retry')}</button></p>:<>
      <AssigneeScope legacy={false} t={t} names={names} emptyNote={t('当前两期没有符合条件的 AL 人员。','No eligible AL people in these periods.')} validDates={valid} selected={people} onChange={people=>setSettings(s=>({...s,people,focus:null}))}/>
      <p>{t('统计人员','Reporting people')} · {people===null?t('全部入选 AL 人员','All eligible AL people'):people.join(', ')||t('未选择人员','No people selected')}</p>
      {!valid&&<p role="alert">{t('请选择有效日期范围。','Choose valid date ranges.')}</p>}
      {cards(report)}
      {report.overlap&&<p className="alarm-warning">{t('两期有重叠，同一 ticket 可能分别计入两期。','Periods overlap. A ticket may appear in both periods.')}</p>}
      <details className="ticket-rules"><summary>{t('查看 / 隐藏计算规则','Show / hide calculation rules')}</summary>
        <ol>
          <li>{t('Job 时长 = jb_report_date − jb_create_date。相同 tt_id 只计一次，取最长有效时长。','Job duration = jb_report_date − jb_create_date. Count each tt_id once using its longest valid interval.')}</li>
          <li>{t('Ticket 必须关联至少一条告警，且所有关联告警 ID 都在白名单中。空告警 ID 会使该 ticket 不合格。','A ticket needs at least one linked alarm, and every linked alarm ID must be allowlisted. Blank alarm IDs disqualify the ticket.')}</li>
          <li>{t('人员取最长记录的 AL，分期取该记录的创建日期。最长时长相同时，取创建时间最早的一条，再按 jb_id 排序确定。人员和时长筛选都在选出最长记录后应用。','Use the winning row’s AL person and creation date. Break duration ties by earliest creation time, then jb_id. Apply personnel and duration filters after selecting the winner.')}</li>
          <li>{t('时间缺失、无效或报告早于创建的 Job 记录不参与取最大值。最长记录 AL 为空的 ticket 排除。','Job rows with missing/invalid times or report time before creation are excluded from maximum selection. Exclude tickets whose winning row has no AL person.')}</li>
          <li>{t('平均 MTTR = 入选 ticket 总时长 ÷ ticket 数。提升率 =（基准均值 − 对比均值）÷ 基准均值 × 100%。','Mean MTTR = total eligible ticket duration / ticket count. Improvement = (baseline mean − comparison mean) / baseline mean × 100%.')}</li>
        </ol><p>{t('已应用告警白名单','Applied alarm allowlist')} · {base?.allowlist.join(', ')||'—'}</p>
      </details>
      {base?.diagnostics&&<p className="alarm-note">{t(`全部导入数据核对：未关联告警 ${base.diagnostics.noAlarms} 个 ticket；含白名单外或空 ID 告警 ${base.diagnostics.outsideAllowlist} 个 ticket；无效时间 ${base.diagnostics.invalidTimeRows} 条 Job。`,`All imported data: ${base.diagnostics.noAlarms} tickets without alarms; ${base.diagnostics.outsideAllowlist} tickets with non-allowlisted or blank alarm IDs; ${base.diagnostics.invalidTimeRows} Job rows with invalid times.`)}</p>}
      <section className="job-rank"><h3>{t('AL 人员 Ticket MTTR 提升率排行','Ticket MTTR improvement by AL person')}</h3><p className="alarm-note">{t('按提升率从高到低排列，点击姓名查看两期 ticket 明细。仅一期有数据的人员列在最后。','Highest improvement first. Select a name for ticket details in both periods. People with data in one period appear last.')}</p>
        <div className="job-rank-table"><table><thead><tr>{[t('人员','Person'),t('基准期 MTTR','Baseline MTTR'),t('对比期 MTTR','Comparison MTTR'),t('提升率','Improvement')].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{ranking.map(r=><tr key={r.assignee}><th><button className="job-rank-person" onClick={()=>{setSettings(s=>({...s,focus:r.assignee}));requestAnimationFrame(()=>document.getElementById('ticket-details')?.scrollIntoView({block:'start'}))}}>{r.assignee}</button></th><td>{duration(r.comparison.baseline.meanSeconds)}</td><td>{duration(r.comparison.current.meanSeconds)}</td><td>{r.comparison.reductionRate===null?'—':`${r.comparison.reductionRate.toFixed(1)}%`}</td></tr>)}</tbody></table></div>
        {!ranking.length&&<p>{t('当前范围没有有效 ticket，请核对导入数据、白名单、人员和日期。','No eligible tickets in this scope. Check imports, allowlist, people and dates.')}</p>}
      </section>
      <section id="ticket-details"><h3>{t('Ticket 明细','Ticket details')}</h3>
        <label className="ticket-person screen-only">{t('查看人员','View person')}<select value={focus.person??''} onChange={e=>setSettings(s=>({...s,focus:e.target.value||null}))}><option value="">{t('跟随当前报表范围','Follow report scope')}</option>{focus.availablePeople.map(n=><option key={n}>{n}</option>)}</select></label>
        <p>{focus.person??t('当前报表人员范围','Current report people')}</p>{cards(focus.comparison)}
        <button className="btn screen-only" disabled={!data||!valid||exporting} onClick={()=>exportExcel(focus.person)}>{t('导出当前明细','Export current details')}</button>
        <p className="alarm-note">{t('打印展示当前页；导出包含当前明细范围内的全部 ticket。','Printing shows the current page. Export includes all tickets in the detail scope.')}</p>
        {data&&valid&&<div className="job-detail-grid">{(['baseline','current'] as const).map(key=><TicketDetailPeriod key={key} data={data} range={settings[key]} people={focus.assignees} hours={limit.hours} offline={offline??undefined} t={t} api={api} title={key==='baseline'?t('基准期 ticket','Baseline tickets'):t('对比期 ticket','Comparison tickets')}/>)}</div>}
      </section>
    </>}
  </section>;
}
