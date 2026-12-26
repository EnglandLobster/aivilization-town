/** What is said of a house the court sells (`courtSale.ts`). */
import { outstandingLoanDebt } from '@aivilization/credit';
import { mortgagedTitleOf } from '@aivilization/world';
import { centsToYuan, dayLengthOfState, formatTownTime } from '../aiNative/selfHeal';
import { propertyName } from '../housing/homeNames';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import type { CourtSale } from './courtSale';

export const buyCall = ({ record }: CourtSale): string =>
  `market_buy(item_or_offer_id="${record.propertyId}")`;

/** The sale, for the judge who ordered it and for whose house it was. */
export function courtSaleText(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  { record, loan, worthCents, askCents, next, closesAt }: CourtSale,
): string {
  const time = (at: number) => formatTownTime(at, dayLengthOfState(state));
  const debtYuan = centsToYuan(Math.ceil(outstandingLoanDebt(loan)));
  return (
    `${propertyName(state.world, manifest.townDefinition, record.propertyId)} 由法院挂牌卖：估价 ${centsToYuan(worthCents)} 元，现在卖 ${centsToYuan(askCents)} 元` +
    (next === undefined ? '' : `，${time(next.at)} 起降到 ${centsToYuan(next.askCents)} 元`) +
    `，到 ${time(closesAt)} 还没有镇上的人买，就卖给镇外的人。卖得的钱先还银行 ${debtYuan} 元，剩下的归房主；卖掉之前还清贷款，房子就不卖了`
  );
}

/** For the borrower, when what is being committed sells their house. */
export function soldHouseText(
  state: OpenSocietyState,
  manifest: Pick<OpenSocietyManifest, 'townDefinition'> | undefined,
  effects: OpenSocietyEffects,
  loanId: string,
  toBankCents: number,
): string | undefined {
  const record = mortgagedTitleOf(state.world, loanId);
  const sold = (effects.worldEvents ?? []).find(
    (event) =>
      event.type === 'PropertyTransferred' &&
      event.payload.transfer.propertyId === record?.propertyId,
  );
  if (record === undefined || sold?.type !== 'PropertyTransferred') return undefined;
  const { price } = sold.payload.transfer;
  return `法院把抵押的 ${propertyName(state.world, manifest?.townDefinition, record.propertyId)} 卖了 ${centsToYuan(price)} 元：还银行 ${centsToYuan(toBankCents)} 元，剩下 ${centsToYuan(price - toBankCents)} 元归房主。这笔房贷就此了结。`;
}
