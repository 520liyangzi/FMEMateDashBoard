import assert from 'node:assert/strict';
import test from 'node:test';
import {captureTicketSnapshot,ticketSheets,ticketFilteredDataset,type TicketSnapshot,type TicketRow} from './ticket-mttr.ts';
import {compareJobProxyMttr} from '../lib/alarm-mttr.ts';
const baseline={from:'2026-11-02',to:'2026-11-06'},current={from:'2026-11-09',to:'2026-11-13'};
const row=(ticketId:string,person:string,date:string,seconds:number):TicketRow=>({ticketId,jobId:'J-'+ticketId,assignee:person,date,seconds,createdAt:date+'T08:00:00',reportedAt:date+'T12:00:00',alarmCount:1});
const rows=[row('B2','Bob',current.from,1800),row('A2','Alice',current.from,0),row('B1','Bob',baseline.from,7200),row('A1','Alice',baseline.from,3600),row('A0','Alice',baseline.from,0)];
const personDays=[{date:baseline.from,assignee:'Alice',count:2,totalSeconds:3600},{date:baseline.from,assignee:'Bob',count:1,totalSeconds:7200},{date:current.from,assignee:'Alice',count:1,totalSeconds:0},{date:current.from,assignee:'Bob',count:1,totalSeconds:1800}];
const snapshot:TicketSnapshot={baseline,current,people:null,focus:null,rows,dataset:{formatVersion:5,source:'alarm-tickets',revision:'r1',allowlist:['X'],alPolicy:{mode:'all',names:[]},days:[],personDays,totalJobs:5,totalAlarms:5,storedRows:5,mappedJobs:5,earliestDate:baseline.from,latestDate:current.from,lastImport:null,lastJobImport:null,unassignedJobs:0,legacyUnlinkedRows:0,needsAlarmReimport:false,diagnostics:{noAlarms:0,outsideAllowlist:0,invalidTimeRows:0,missingALTickets:0}}};
test('ticket export counts zero intervals, computes weighted ticket means and has four ranking columns',()=>{
 const sheets=ticketSheets(snapshot,'en');
 assert.deepEqual(sheets[0].rows.map(r=>[r.Tickets,r['Mean MTTR (seconds)']]),[[3,3600],[2,900]]);
 assert.deepEqual(Object.keys(sheets[1].rows[0]),['AL person','Baseline MTTR (seconds)','Comparison MTTR (seconds)','Improvement (%)']);
 assert.equal(sheets[1].rows[0]['AL person'],'Alice');assert.equal(sheets[1].rows[0]['Improvement (%)'],100);
 assert.equal(sheets[2].rows.length,3);assert.match(sheets[4].rows[0].Rule as string,/every linked alarm ID/);
 const alice=ticketSheets(snapshot,'zh','Alice');assert.deepEqual(alice[0].rows.map(r=>[r['Ticket 数'],r['平均 MTTR（秒）']]),[[2,1800],[1,0]]);
});
test('offline cap removes the whole ticket and keeps equality and zero-valued groups',()=>{
 const data=ticketFilteredDataset({...snapshot,hours:1});
 assert.equal(data!.totalJobs,4);assert.equal(data!.durationFilter!.excludedJobs,1);
 const c=compareJobProxyMttr(data,baseline,current,['Alice']);assert.equal(c.current.count,1);assert.equal(c.reductionRate,100);
 const sheets=ticketSheets({...snapshot,hours:1},'en');assert.equal(sheets[2].rows.length,2);
 assert.equal(ticketSheets({...snapshot,people:[]},'en')[0].rows[0].Tickets,0);
});
test('capture checks revisions and complete totals before including ticket data in exports',async()=>{
 const api=async(url:string)=>url==='/api/mttr/tickets'?snapshot.dataset:{revision:'r1',total:5,rows};
 const captured=await captureTicketSnapshot(api,snapshot);assert.equal(captured.rows.length,5);
 await assert.rejects(()=>captureTicketSnapshot(async(url)=>url==='/api/mttr/tickets'?snapshot.dataset:{revision:'r2',total:5,rows},snapshot),/changed/);
 await assert.rejects(()=>captureTicketSnapshot(async(url)=>url==='/api/mttr/tickets'?snapshot.dataset:{revision:'r1',total:5,rows:[...rows.slice(1),rows[1]]},snapshot),/Invalid ticket details/);
});
