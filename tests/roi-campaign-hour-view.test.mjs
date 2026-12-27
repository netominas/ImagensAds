import test from 'node:test';
import assert from 'node:assert/strict';
import {groupUpdateHours} from '../apps/roi/public/campaign-updates.js';

test('hourly campaign view adds comparable intervals across days using their Brasilia midpoint',()=>{
 const point=(day,start,end,cost,revenue,status='ok')=>({day,captured_at:day+'T'+end+'Z',delta:{since:day+'T'+start+'Z',cost,revenue,status}});
 const rows=groupUpdateHours([
  point('2026-12-20','12:20','13:20',10,30),
  point('2026-12-21','12:20','13:20',90,90),
  point('2026-12-21','13:20','14:20',0,5),
  point('2026-12-22','12:20','13:20',80,80,'revision'),
  point('2026-12-23','11:50','13:50',80,80)
 ]);
 assert.equal(rows.length,24);
 assert.deepEqual(rows[9],{hour:9,days:2,cost:100,revenue:120,profit:20,roi:.2});
 assert.deepEqual(rows[10],{hour:10,days:1,cost:0,revenue:5,profit:5,roi:null});
 assert.deepEqual(rows[8],{hour:8,days:0,cost:null,revenue:null,profit:null,roi:null});
});
