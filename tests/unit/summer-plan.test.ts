import { expect, it } from 'vitest';
import { mayConflict, sessionEstimate, summerPlan } from '@/lib/summer-plan';
import { SUMMER_WEEKS, type CampPricing } from '@/lib/types';

const [week,next] = SUMMER_WEEKS;
const session = { id:'a', label:'Climbing', startDate:week.start,endDate:week.end, startTime:'9:00 AM',endTime:'Noon',
  earlyDropOff:null, latePickup:null };
const rate: CampPricing = {id:'price',label:'Tuition',unit:'PER_WEEK',amount:325,durationWeeks:null,ageQualifier:null,discountNotes:null};

it('separates adjacent times, detects possible conflicts and counts multiweek picks once', () => {
  expect(mayConflict(session,{...session,id:'b',startTime:'12:00 PM',endTime:'3:00 PM'})).toBe(false);
  expect(mayConflict(session,{...session,id:'b',startTime:null})).toBe(true);
  const item = {session,pricing:[rate]};
  const plan = summerPlan([item,item,{session:{...session,id:'b',endDate:next.start},pricing:[rate]}]);
  expect(plan).toMatchObject({total:325,count:2,unknown:1});
  expect(plan.conflicts.size).toBe(2);
  expect(plan.weeks[0].conflict).toBe(true);
  expect(plan.weeks[1].conflict).toBe(false);
  expect(plan.weeks[1].days).toEqual([true,false,false,false,false]);
  expect(plan.weeks[2].count).toBe(0);
});

it('ignores unrelated, conditional and daily rates when estimating a week', () => {
  expect(sessionEstimate({session,pricing:[{...rate,scheduleId:'other'},{...rate,ageQualifier:'Teens'},{...rate,unit:'PER_DAY'}]})).toBeNull();
  expect(sessionEstimate({session,pricing:[rate,{...rate,scheduleId:'a',unit:'PER_SESSION',amount:400}]})).toBe(400);
  expect(sessionEstimate({session,pricing:[{...rate,amount:0}]})).toBe(0);
});

it('does not quote a member price, shorter week or unrelated track as regular tuition', () => {
  const member = {...rate,label:'Museum members',amount:290};
  expect(sessionEstimate({session,pricing:[member]})).toBeNull();
  expect(sessionEstimate({session,pricing:[member,{...rate,label:'Nonmembers'}]})).toBe(325);
  expect(sessionEstimate({session,pricing:[{...rate,label:'Four-day camp',amount:320},{...rate,label:'Five-day camp',amount:400}]})).toBe(400);
  expect(sessionEstimate({session,pricing:[rate,{...rate,label:'Advanced',amount:475}]})).toBeNull();
  expect(sessionEstimate({session,pricing:[{...rate,durationWeeks:2}]})).toBeNull();
});
