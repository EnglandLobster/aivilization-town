import { expect, test } from 'vitest';
import { wakeReasonText } from './plainText';

const text = (reason: string) => wakeReasonText(reason, () => '王俊杰');

test('a resident reads what ended, not that something did', () => {
  expect(text('body-completed:go')).toBe('你到了要去的地方');
  expect(text('activity-completed:sleep')).toBe('你睡醒了');
  expect(text('activity-completed:labor')).toBe('你下工了');
  expect(text('body-stopped:out-of-stock')).toBe('你要做的事中途停下了：没有货了');
  expect(text('scheduled-wake')).toBe('你约定的醒来时间到了');
});

test('no code reaches the resident, known or not', () => {
  for (const reason of [
    'body-completed:new-kind',
    'activity-completed:new-kind',
    'body-stopped:refused:some-error',
    'interrupt:body-threshold:new-axis',
    'interrupt:self-condition:x',
    'transit-cancelled:ride-1',
    'turn-active',
    'some-new-reason:id-1',
  ])
    expect(text(reason), reason).not.toMatch(/[a-z]/iu);
});
