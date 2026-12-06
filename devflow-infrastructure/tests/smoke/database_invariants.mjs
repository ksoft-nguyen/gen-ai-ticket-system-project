import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createDatabase,TypeOrmWorkflowStore} from './dist/database/database.js';
import {TypeOrmWorkspaceStore} from './dist/database/workspace-store.js';
import {WorkflowService} from './dist/workflow/workflow.service.js';
const db=createDatabase(process.env.DATABASE_URL);
await db.initialize();
const storage=new TypeOrmWorkspaceStore(db);
const store=new TypeOrmWorkflowStore(db);
const service=new WorkflowService(store);
const actor={userId:'demo-requester',tenantId:'demo-tenant',projectIds:['demo-sdlc'],role:'REQUESTER'};
const input={projectId:'demo-sdlc',type:'SOFTWARE_SUPPORT',title:'Atomicity probe',description:'Synthetic rollback test'};
try {
  const ticket=await service.create(actor,input,randomUUID());
  const outbox=(await storage.find('outbox')).find(row=>row.envelope?.payload?.ticket_id===ticket.id);
  const failedId=randomUUID();
  const failed={...ticket,id:failedId,workflowId:randomUUID(),currentAttemptId:randomUUID()};
  failed.attempts=[{...ticket.attempts[0],id:failed.currentAttemptId}];
  await assert.rejects(store.create(failed,outbox.envelope));
  assert.equal((await storage.find('tickets',{id:failedId})).length,0,'Ticket must roll back when outbox write fails');
  // Publisher replay uses exactly the same event identity; the current attempt stays unique.
  for(let tries=0;tries<45;tries++) {
    const current=await store.get(ticket.id);
    if(current.attempts[0].state==='WAITING_REVIEW') break;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  const before=await store.get(ticket.id);
  assert.equal(before.attempts[0].state,'WAITING_REVIEW');
  await storage.update('outbox',{id:outbox.id},{published_at:null,locked_until:null,claim_id:null});
  await new Promise(resolve=>setTimeout(resolve,4000));
  const after=await store.get(ticket.id);
  assert.deepEqual(after,before,'Replay must have no duplicate business effects');
  await assert.rejects(storage.update('attempts',{id:before.currentAttemptId},{artifact_hash:'changed'}));
  console.log(JSON.stringify({status:'passed',checks:['transaction-rollback','broker-replay','evidence-immutability']}));
} finally {await db.destroy();}
