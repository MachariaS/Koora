import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Terms of Service',
  alternates: { canonical: '/terms' },
  description: 'The terms that apply when you or your organisation use Koora.',
};

const EFFECTIVE_DATE = '12 December 2026';
const CONTACT_EMAIL = 'privacy@koorahr.me';

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 space-y-3">
      <h2 className="text-lg font-semibold text-white">{title}</h2>
      <div className="space-y-3 text-[15px] leading-7 text-neutral-400">{children}</div>
    </section>
  );
}

function List({ children }: { children: React.ReactNode }) {
  return <ul className="list-disc space-y-1.5 pl-5 marker:text-neutral-600">{children}</ul>;
}

const link = 'text-teal-400 hover:underline';

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-200 antialiased">
      <header className="border-b border-white/[0.06]">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-6">
          <Link href="/" aria-label="Koora home">
            <Image src="/logo-dark.svg" alt="Koora" width={83} height={18} priority />
          </Link>
          <Link href="/" className="text-sm text-neutral-400 transition hover:text-white">
            ← Back to Koora
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-10 px-6 py-14">
        <div className="space-y-3">
          <h1 className="text-3xl font-bold tracking-tight text-white">Terms of Service</h1>
          <p className="text-sm text-neutral-500">Effective {EFFECTIVE_DATE}</p>
          <p className="text-[15px] leading-7 text-neutral-400">
            These terms govern your use of Koora (&ldquo;Koora&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;), the people
            analytics platform at <Link href="/" className={link}>koorahr.me</Link>. By creating an account or using
            Koora you agree to them. If you use Koora for an organisation, you agree on its behalf and confirm you
            have authority to do so; &ldquo;you&rdquo; then means both you and that organisation.
          </p>
        </div>

        <Section id="service" title="1. The service">
          <p>
            Koora lets organisations import HR and recruiting data from files and connected tools, map it to a
            standard set of fields, and see workforce metrics, dashboards and AI-assisted answers. We may change,
            add or remove features as the product develops. If we remove something you rely on, we will try to
            tell you in advance.
          </p>
        </Section>

        <Section id="accounts" title="2. Accounts">
          <List>
            <li>You must be at least 18 and give accurate sign-up information.</li>
            <li>You are responsible for activity on your account and for keeping your sign-in secure. Tell us promptly if you think it has been misused.</li>
            <li>Your organisation decides who has access to its workspace and is responsible for their use of it.</li>
          </List>
        </Section>

        <Section id="data" title="3. Your data">
          <p>
            You keep all rights to the data you upload or connect (&ldquo;Customer Data&rdquo;). You give us
            permission to host, process and display it only as needed to provide Koora to you, as described in
            our <Link href="/privacy" className={link}>Privacy Policy</Link>. For workforce data, your organisation
            is the controller and we process it on your instructions.
          </p>
          <p>You confirm that:</p>
          <List>
            <li>you have the right to share the Customer Data with us, including any notices to or consents from employees and candidates that the law requires;</li>
            <li>you will not upload sensitive categories of data, such as health, religion, ethnicity, sexual orientation or biometric data, which Koora is not designed to hold.</li>
          </List>
          <p>
            You can export or delete your data in the app or by asking us. When an account is closed we delete
            its data within 30 days, except where the law requires us to keep it.
          </p>
        </Section>

        <Section id="acceptable-use" title="4. Acceptable use">
          <p>You agree not to:</p>
          <List>
            <li>use Koora to break the law, or to discriminate against, harass or unlawfully monitor anyone;</li>
            <li>try to access another organisation&rsquo;s data, or probe, scan or test Koora&rsquo;s security without our written permission;</li>
            <li>disrupt the service, overload it, or get around usage limits;</li>
            <li>copy, resell or reverse-engineer Koora, or use it to build a competing product;</li>
            <li>upload malware or content you have no right to share.</li>
          </List>
          <p>We may suspend access that breaks these rules or puts other customers or the service at risk, and will tell you why where we can.</p>
        </Section>

        <Section id="ai" title="5. AI features">
          <p>
            Some features, such as column mapping suggestions and Ask Koora, use AI. Their output can be wrong or
            incomplete. Check it before you rely on it, and do not use Koora as the only basis for decisions about
            individual people, such as hiring, pay or dismissal. We do not use your data to train AI models.
          </p>
        </Section>

        <Section id="third-parties" title="6. Connected services">
          <p>
            When you connect a service such as Google Sheets, Greenhouse or Airtable, your use of that service is
            governed by its own terms. We access it only with the permissions you grant, and you can disconnect it
            at any time.
          </p>
        </Section>

        <Section id="fees" title="7. Fees">
          <p>
            Koora is currently offered free of charge or under a separate pilot agreement. If we introduce paid
            plans, we will tell you the prices before they apply to you, and any separate written agreement
            between you and us will take precedence over these terms where they differ.
          </p>
        </Section>

        <Section id="ip" title="8. Our rights">
          <p>
            Koora, including its software, design and content, belongs to us and our licensors. These terms give
            you a right to use it, not ownership of it. If you send us feedback, we may use it without any
            obligation to you.
          </p>
        </Section>

        <Section id="warranty" title="9. Disclaimer">
          <p>
            We work to keep Koora accurate, available and secure, but it is provided &ldquo;as is&rdquo; and
            &ldquo;as available&rdquo;. To the extent the law allows, we make no other promises, including that it
            will be uninterrupted or error-free, or that metrics and AI output will be complete or correct.
          </p>
        </Section>

        <Section id="liability" title="10. Limitation of liability">
          <p>
            To the extent the law allows, neither you nor we are liable for indirect or consequential losses, such
            as lost profits, revenue or data, and our total liability arising from Koora in any 12-month period
            is limited to the greater of the amount you paid us in that period and USD 100. Nothing in these terms
            limits liability that cannot be limited by law, such as for fraud.
          </p>
        </Section>

        <Section id="ending" title="11. Ending your use">
          <p>
            You can stop using Koora and ask us to close your account at any time. We may end or suspend your
            access if you seriously or repeatedly break these terms, or if we stop offering Koora, in which case we
            will give you reasonable notice and a chance to export your data where we can.
          </p>
        </Section>

        <Section id="changes" title="12. Changes to these terms">
          <p>
            We may update these terms. We will change the effective date above and tell account holders by email
            or in the app about significant changes before they take effect. If you keep using Koora after that,
            the new terms apply.
          </p>
        </Section>

        <Section id="law" title="13. Governing law">
          <p>
            These terms are governed by the laws of Kenya, and the courts of Kenya have jurisdiction over any
            dispute, unless the law where you live gives you the right to bring a claim elsewhere.
          </p>
        </Section>

        <Section id="contact" title="14. Contact">
          <p>
            Questions about these terms? Email{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} className={link}>{CONTACT_EMAIL}</a>.
          </p>
        </Section>
      </main>

      <footer className="border-t border-white/[0.06] px-6 py-8">
        <div className="mx-auto flex max-w-3xl items-center justify-between text-xs">
          <p className="text-neutral-600">&copy; {new Date().getFullYear()} Koora</p>
          <Link href="/privacy" className="text-neutral-500 transition hover:text-white">Privacy Policy</Link>
        </div>
      </footer>
    </div>
  );
}
