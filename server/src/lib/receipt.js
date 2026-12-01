/**
 * Receipt rendering.
 *
 * The text is produced on the server from the committed rows, so the message the
 * member receives can never disagree with the ledger. WhatsApp sharing is a deep
 * link opened by the device — no provider, no cost, and nothing is sent without a
 * human tapping "send".
 */
import { formatDisplayDate } from '../domain/dates.js';
import { formatINR } from '../domain/money.js';

/**
 * @param {object} params
 * @param {{name?:string, phone?:string, address?:string}} params.gym
 * @param {{member_code:string, name:string}} params.member
 * @param {{plan_name:string, start_date:string, end_date:string, price_paise:number, discount_paise:number, admission_fee_paise:number, total_paise:number}} params.subscription
 * @param {{receipt_no:string, amount_paise:number, method:string, paid_on:string, voided_at?:string|null}} params.payment
 * @param {number} params.balancePaise remaining balance on the subscription after this payment
 */
export function buildReceiptText({ gym, member, subscription, payment, balancePaise }) {
  const gymName = (gym?.name || 'RE GYM').trim();
  const methodLabel = METHOD_LABELS[payment.method] ?? payment.method;

  const lines = [gymName];
  lines.push(`Receipt ${payment.receipt_no} | ${formatDisplayDate(payment.paid_on)}`);
  lines.push(`Member: ${member.member_code} - ${member.name}`);
  lines.push(
    `Plan: ${subscription.plan_name} (${formatDisplayDate(subscription.start_date)} to ${formatDisplayDate(subscription.end_date)})`,
  );

  // Show the breakdown only when something other than the plain plan price applies.
  const extras = [];
  if (subscription.admission_fee_paise > 0) extras.push(`Admission ${formatINR(subscription.admission_fee_paise)}`);
  if (subscription.discount_paise > 0) extras.push(`Discount -${formatINR(subscription.discount_paise)}`);
  if (extras.length > 0) {
    lines.push(`Plan ${formatINR(subscription.price_paise)} | ${extras.join(' | ')}`);
  }

  lines.push(`Paid: ${formatINR(payment.amount_paise)} by ${methodLabel}`);
  lines.push(`Balance: ${formatINR(balancePaise)}`);
  if (payment.voided_at) lines.push('STATUS: VOIDED');
  lines.push('Thank you!');

  if (gym?.phone) lines.push(gym.phone);
  if (gym?.address) lines.push(gym.address);

  return lines.join('\n');
}

const METHOD_LABELS = {
  cash: 'cash',
  upi: 'UPI',
  card: 'card',
  bank: 'bank transfer',
  other: 'other',
};

/**
 * `https://wa.me/91XXXXXXXXXX?text=...` — India country code prepended when the
 * stored number is a bare 10-digit mobile. Returns null when there is no usable
 * number, so the UI can offer "copy" instead of a broken link.
 *
 * @param {string|null|undefined} mobile
 * @param {string} text
 */
export function waMeUrl(mobile, text) {
  const digits = String(mobile ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `https://wa.me/91${digits}?text=${encodeURIComponent(text)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
  return null;
}

/**
 * Full receipt payload for the API.
 *
 * @param {object} params
 * @param {object} params.payment   row from payments.repo.findById
 * @param {object} params.member
 * @param {object} params.subscription
 * @param {{name?:string, phone?:string, address?:string}} params.gym
 * @param {number} params.balancePaise
 */
export function buildReceipt({ payment, member, subscription, gym, balancePaise }) {
  const text = buildReceiptText({
    gym,
    member: { member_code: member.member_code, name: member.name ?? payment.member_name },
    subscription,
    payment,
    balancePaise,
  });

  return {
    receipt_no: payment.receipt_no,
    paid_on: payment.paid_on,
    amount_paise: payment.amount_paise,
    method: payment.method,
    voided: Boolean(payment.voided_at),
    member: {
      member_code: member.member_code,
      name: member.name ?? payment.member_name,
      mobile: member.mobile ?? payment.member_mobile ?? null,
    },
    period: {
      plan_name: subscription.plan_name,
      start_date: subscription.start_date,
      end_date: subscription.end_date,
    },
    breakdown: {
      price_paise: subscription.price_paise,
      discount_paise: subscription.discount_paise,
      admission_fee_paise: subscription.admission_fee_paise,
      total_paise: subscription.total_paise,
      balance_paise: balancePaise,
    },
    gym: { name: gym?.name ?? 'RE GYM', phone: gym?.phone ?? null, address: gym?.address ?? null },
    text,
    wa_me_url: waMeUrl(member.mobile ?? payment.member_mobile, text),
  };
}
