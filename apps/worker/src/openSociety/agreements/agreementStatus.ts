/** What an agreement stands at, in a word: every way one can end is a thing of its own. */
import type { Agreement, AgreementEnding } from '@aivilization/agreements';

const STATUS: Readonly<Record<Agreement['status'], string>> = {
  open: '待答复',
  accepted: '已达成',
  declined: '已拒绝',
  countered: '已被新的一份代替',
  withdrawn: '已撤回',
  expired: '已过期',
  overtaken: '要改要停的那件事已经了结，这份提议作废',
  ended: '已结束',
};

const ENDINGS: Readonly<Record<AgreementEnding['why'], string>> = {
  term: '到期结束',
  agreed: '双方说好，已结束',
  renewed: '另签了新的，这份已结束',
  judge: '法官判了，已结束',
  unpaid: '欠租收回，已结束',
  'one-party': '房子归了租客自己，已结束',
  'party-gone': '一方不在了，已结束',
  'laid-off': '人辞退了，已结束',
  resigned: '人辞工了，已结束',
  retired: '人退休了，已结束',
  'firm-closed': '店关了，已结束',
};

export const agreementStatusText = ({
  status,
  ended,
}: {
  readonly status: Agreement['status'];
  readonly ended?: AgreementEnding;
}): string => (ended === undefined ? STATUS[status] : ENDINGS[ended.why]);
