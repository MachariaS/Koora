import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  alternates: { canonical: '/privacy' },
  description: 'How Koora collects, uses, shares and protects personal data.',
};

const EFFECTIVE_DATE = '11 December 2026';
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

const SUBPROCESSORS: [string, string, string][] = [
  ['Clerk', 'Sign-in and account management', 'United States'],
  ['Vercel', 'Hosting of the Koora web application', 'European Union (Dublin)'],
  ['Heroku (Salesforce)', 'Database, background processing and job queue', 'European Union'],
  ['Cloudflare R2', 'Storage of uploaded files', 'Cloudflare network'],
  ['Groq', 'AI processing for column mapping and Ask Koora', 'United States'],
  ['Google (Gemini API)', 'Backup AI processing when Groq is unavailable, only for requests that carry no customer data', 'United States'],
  ['Google (Sheets API)', 'Reading spreadsheets you choose to connect', 'Google network'],
];

export default function PrivacyPage() {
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
          <h1 className="text-3xl font-bold tracking-tight text-white">Privacy Policy</h1>
          <p className="text-sm text-neutral-500">Effective {EFFECTIVE_DATE}</p>
          <p className="text-[15px] leading-7 text-neutral-400">
            Koora (&ldquo;Koora&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;) is a people analytics platform at{' '}
            <Link href="/" className="text-teal-400 hover:underline">koorahr.me</Link>. Organisations use it to
            bring together their HR and recruiting data and see workforce metrics. This policy explains what
            personal data we handle, why, who we share it with, and the choices you have.
          </p>
        </div>

        <Section id="roles" title="1. Our role">
          <p>
            <strong className="text-neutral-200">Account data.</strong> For information about the people who sign up
            and use Koora, we decide how it is used and are responsible for it as the controller.
          </p>
          <p>
            <strong className="text-neutral-200">Workforce data.</strong> For employee and recruiting records that an
            organisation imports into Koora, the organisation is the controller and we process that data on its
            behalf and on its instructions. If you are an employee whose data appears in Koora, contact your
            employer first about access or correction. We will help them respond.
          </p>
        </Section>

        <Section id="collect" title="2. Data we collect">
          <p><strong className="text-neutral-200">Account information</strong> that you give us when you sign up or sign in, including with Google:</p>
          <List>
            <li>your name, email address and profile picture</li>
            <li>the organisation you belong to</li>
          </List>
          <p><strong className="text-neutral-200">Workforce data</strong> that your organisation uploads or connects, which may include:</p>
          <List>
            <li>employee name, work email, employee ID</li>
            <li>department, job title, level, location and manager</li>
            <li>employment type, status, start date and end date</li>
            <li>recruiting data such as open roles, applications and offers</li>
          </List>
          <p><strong className="text-neutral-200">Connection credentials</strong> for the data sources you connect, such as Google OAuth tokens or API keys. We use them only to fetch the data you asked us to import.</p>
          <p><strong className="text-neutral-200">Usage and technical data</strong>, such as dashboard layouts you save, import history, IP address, browser type and server logs used to run and secure the service.</p>
          <p>
            We do not ask for sensitive categories of data, such as health, religion or biometrics. Please do not
            upload them.
          </p>
        </Section>

        <Section id="google" title="3. Google user data">
          <p>
            If you connect Google Sheets, Koora asks Google for <strong className="text-neutral-200">read-only</strong>{' '}
            access to your spreadsheets (<code className="rounded bg-neutral-900 px-1.5 py-0.5 text-[13px] text-neutral-300">spreadsheets.readonly</code>).
            We use this access only to read the spreadsheet you choose and import its rows into your organisation&rsquo;s
            Koora workspace, including the syncs you start.
          </p>
          <List>
            <li>We never change or delete anything in your Google account.</li>
            <li>We do not sell Google user data or use it for advertising.</li>
            <li>We do not use Google user data to develop, improve or train generalised AI or machine-learning models.</li>
            <li>
              People at Koora do not read your Google data unless you ask for support and agree to it, it is needed
              for security, or the law requires it.
            </li>
            <li>We do not transfer Google user data to others except as needed to provide the service, as described in this policy.</li>
          </List>
          <p>
            Koora&rsquo;s use and transfer of information received from Google APIs will adhere to the{' '}
            <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer" className="text-teal-400 hover:underline">
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements.
          </p>
          <p>
            You can remove Koora&rsquo;s access at any time from{' '}
            <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer" className="text-teal-400 hover:underline">
              your Google Account permissions
            </a>
            , or by deleting the data source in Koora, which also deletes the stored tokens.
          </p>
        </Section>

        <Section id="use" title="4. How we use data">
          <List>
            <li>to provide Koora: import, clean and map data, calculate metrics and show dashboards</li>
            <li>to sign you in and keep accounts secure</li>
            <li>to provide AI features you use (see below)</li>
            <li>to support you, fix problems, and keep the service reliable</li>
            <li>to meet legal obligations</li>
          </List>
          <p>We do not sell personal data, and we do not use workforce data for advertising.</p>
        </Section>

        <Section id="ai" title="5. AI features">
          <p>
            Koora uses AI services to suggest how your columns map to Koora fields, and to answer questions you
            ask in Ask Koora. For column mapping we send the column headers and a small sample of values from the
            file or sheet. For Ask Koora we send your question and the relevant summary metrics. We process
            this through provider APIs to return a result to you, and we do not use your data to train AI models.
          </p>
          <p>
            Before anything is sent, we replace people&rsquo;s names, email addresses, phone numbers and record IDs
            with placeholders such as [PERSON_1], and put the real values back only when the answer reaches you.
          </p>
        </Section>

        <Section id="sharing" title="6. Who we share data with">
          <p>We share data only with service providers that help us run Koora, under contracts that limit their use of it:</p>
          <div className="overflow-hidden rounded-xl ring-1 ring-neutral-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-900 text-neutral-300">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Provider</th>
                  <th className="px-4 py-2.5 font-medium">Purpose</th>
                  <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Location</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800 text-neutral-400">
                {SUBPROCESSORS.map(([name, purpose, where]) => (
                  <tr key={name}>
                    <td className="px-4 py-2.5 text-neutral-300">{name}</td>
                    <td className="px-4 py-2.5">{purpose}</td>
                    <td className="hidden px-4 py-2.5 sm:table-cell">{where}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            An Owner or Admin can share a dashboard as a read-only link. Anyone with the link (and its
            password, if one is set) can see the dashboard&rsquo;s figures until the link expires or is turned
            off. Shared views never show restricted fields or lists of people by name.
          </p>
          <p>
            An organisation can be managed by another, such as an HR agency running it for a client. That
            gives the agency no access by itself: only people the client has as members can see its data.
            The client&rsquo;s weekly report can carry the agency&rsquo;s name and logo.
          </p>
          <p>
            We may also disclose data if the law requires it, to protect people&rsquo;s rights and safety, or as
            part of a merger or sale of the business, in which case this policy will continue to apply.
          </p>
        </Section>

        <Section id="transfers" title="7. International transfers">
          <p>
            Koora&rsquo;s database and application hosting are in the European Union. Some providers above process
            data in other countries, including the United States. Where that happens we rely on safeguards
            such as standard contractual clauses.
          </p>
        </Section>

        <Section id="retention" title="8. How long we keep data">
          <List>
            <li>Workforce data is kept while your organisation uses Koora, until it is deleted in the app or on request.</li>
            <li>Deleting a data source deletes its mappings, import history and stored credentials, and you can choose to delete the employee records it imported.</li>
            <li>Uploaded files are kept in our file storage for 30 days after they were last imported, so a mapping can be corrected, and are deleted sooner when their data source or your organisation is deleted.</li>
            <li>The Owner of an organisation can delete it in Settings, which deletes its data and files, and the Koora accounts of members who belong to no other organisation, straight away.</li>
            <li>When an account is closed we delete its data within 30 days, except where the law requires us to keep it.</li>
          </List>
        </Section>

        <Section id="security" title="9. Security">
          <p>
            Data is encrypted in transit (HTTPS/TLS) and stored with providers that encrypt it at rest. Each
            organisation&rsquo;s data is kept separate, and access is limited to people who need it. No system is
            perfectly secure, but we work to protect your data and will tell affected customers about any
            breach as the law requires.
          </p>
        </Section>

        <Section id="rights" title="10. Your rights">
          <p>
            Depending on where you live, including under the EU/UK GDPR and Kenya&rsquo;s Data Protection Act, 2019, you
            may have the right to access, correct, delete or export your data, and to object to or restrict
            how it is used. To use these rights, email{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-teal-400 hover:underline">{CONTACT_EMAIL}</a>.
            We will reply within 30 days. You may also complain to your local data protection authority.
          </p>
        </Section>

        <Section id="children" title="11. Children">
          <p>Koora is a business tool and is not intended for anyone under 18.</p>
        </Section>

        <Section id="changes" title="12. Changes to this policy">
          <p>
            We may update this policy. We will change the effective date above, and tell account holders by email or in the
            app about any significant changes.
          </p>
        </Section>

        <Section id="contact" title="13. Contact">
          <p>
            Questions about privacy? Email{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-teal-400 hover:underline">{CONTACT_EMAIL}</a>.
          </p>
        </Section>
      </main>

      <footer className="border-t border-white/[0.06] px-6 py-8">
        <div className="mx-auto flex max-w-3xl items-center justify-between text-xs">
          <p className="text-neutral-600">&copy; {new Date().getFullYear()} Koora</p>
          <Link href="/terms" className="text-neutral-500 transition hover:text-white">Terms of Service</Link>
        </div>
      </footer>
    </div>
  );
}
