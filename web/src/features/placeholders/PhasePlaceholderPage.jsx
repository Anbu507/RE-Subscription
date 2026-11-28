import { Link } from 'react-router-dom';
import { Icon } from '../../components/ui/Icons.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Surface.jsx';
import { PhaseBadge } from '../../components/ui/Badges.jsx';
import { ButtonLink } from '../../components/ui/Button.jsx';

/**
 * Placeholder for a module that belongs to a later phase.
 *
 * It states plainly what is missing, what already exists behind it, and what the
 * owner can do today — never a fake empty table that looks like "zero records".
 */
export function PhasePlaceholderPage({ title, phase, description, features = [], readyNow = [] }) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">{title}</h2>
            <PhaseBadge phase={phase} />
          </div>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-zinc-400">{description}</p>
        </div>
      </div>

      <Card className="border-dashed">
        <CardHeader
          title="Not built yet — and that is on purpose"
          description={`This screen is scheduled for Phase ${phase}. No placeholder numbers are shown, because invented figures are worse than none.`}
          icon={<Icon name="clock" className="h-4 w-4" />}
        />
        <CardBody>
          <ul className="grid gap-3 sm:grid-cols-2">
            {features.map((feature) => (
              <li key={feature} className="flex items-start gap-2.5 rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2.5">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md bg-zinc-800 text-zinc-500">
                  <Icon name="chevronRight" className="h-3 w-3" />
                </span>
                <span className="text-xs leading-relaxed text-zinc-300">{feature}</span>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>

      {readyNow.length > 0 && (
        <Card>
          <CardHeader title="What you can do today" icon={<Icon name="check" className="h-4 w-4" />} />
          <CardBody className="space-y-2">
            {readyNow.map((item) => (
              <div key={item.to} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white">{item.title}</p>
                  <p className="text-[11px] text-zinc-500">{item.text}</p>
                </div>
                <ButtonLink to={item.to} variant="secondary" size="sm" iconRight="chevronRight">
                  Open
                </ButtonLink>
              </div>
            ))}
          </CardBody>
        </Card>
      )}

      <p className="text-center text-[11px] text-zinc-600">
        See the roadmap in <Link to="/" className="font-semibold text-lime-300 hover:text-lime-200">the dashboard</Link>.
      </p>
    </div>
  );
}

export function RenewalsPage() {
  return (
    <PhasePlaceholderPage
      title="Renewals"
      phase={4}
      description="The expiring and expired queue, and the two-input renewal the counter already knows: pick the member, pick a plan, confirm."
      features={[
        'Memberships expiring in the next 7 days, and already expired ones',
        'One-tap renewal that keeps every previous period intact',
        'Renewal date defaults to today if lapsed, otherwise the day after expiry',
        'Custom plan durations and the ₹500 admission fee applied once',
      ]}
      readyNow={[
        { to: '/gate', title: 'Check a member at the gate', text: 'See status and days remaining before renewing.' },
        { to: '/members', title: 'Find the member', text: 'Search the register by ID, name or mobile.' },
      ]}
    />
  );
}

export function PaymentsPage() {
  return (
    <PhasePlaceholderPage
      title="Payments"
      phase={4}
      description="Collections, part payments, outstanding dues and WhatsApp receipts — recorded against the member and the exact subscription period they pay for."
      features={[
        'Record cash, UPI, card or bank transfer against a subscription',
        'Full and part payments, with the balance calculated automatically',
        'Sequential receipt numbers that never repeat',
        'Share the receipt on WhatsApp — no message is sent automatically',
      ]}
      readyNow={[
        { to: '/members', title: 'Open a member record', text: 'Payment history will live on each member profile.' },
        { to: '/gate', title: 'Check dues at the counter', text: 'A dues badge is already shown where balances exist.' },
      ]}
    />
  );
}

export function ReportsPage() {
  return (
    <PhasePlaceholderPage
      title="Reports"
      phase={5}
      description="Daily collection, monthly revenue, outstanding dues and renewal history — date-ranged, exportable, and reconciled against the payment records."
      features={[
        'Day book: today’s collections split by cash, UPI, card and bank',
        'Monthly revenue with admissions separated from memberships',
        'Pending payments and expired memberships',
        'Export to Excel or CSV for any date range',
      ]}
      readyNow={[
        { to: '/', title: 'Dashboard', text: 'Live member counts and this month’s registrations.' },
        { to: '/members', title: 'Member register', text: 'Counts by record status, searchable and exportable later.' },
      ]}
    />
  );
}
