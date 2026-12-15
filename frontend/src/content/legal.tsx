import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Ul } from '@/components/public/Ul'

export const LEGAL_UPDATED = '15 December 2026'
export const ISSUES_URL = 'https://github.com/PravinRaj01/Synapsed/issues'

export type LegalSection = { id: string; title: string; body: ReactNode }

export const PRIVACY: LegalSection[] = [
  {
    id: 'what',
    title: 'What Synapsed stores',
    body: (
      <Ul
        items={[
          <><strong>Your account:</strong> your name and email address, or the basic profile Google gives us if you sign in with Google. Passwords are handled by the sign-in service and are stored hashed.</>,
          <><strong>Your workspace:</strong> the company, industry, product and campaign details you enter, and the members of the workspace with their roles.</>,
          <><strong>Your research:</strong> the files and text you upload, transcripts of audio you upload, and what the analysis produces from them (insights, themes, roadmap items, PRDs, chat history).</>,
          <><strong>Jira connection (optional):</strong> if an owner or PM connects Jira, Synapsed stores the Jira site name and address, the chosen project and issue type, and the access and refresh tokens Atlassian issues. The tokens are encrypted and are never shown in the app. Synapsed does not store your Atlassian password, does not copy Jira users or account IDs, and keeps no copy of your Jira issues beyond the issue key of each PRD it sent.</>,
          <><strong>Notion connection (optional):</strong> if an owner or PM connects Notion, Synapsed stores the name of your Notion workspace, the page you chose to send to, and the access token Notion issues. The token is encrypted and is never shown in the app. Synapsed does not store your Notion password, does not read your other Notion pages, and keeps no copy of what it sent beyond the address of the page it made for each PRD.</>,
        ]}
      />
    ),
  },
  {
    id: 'google',
    title: 'Signing in with Google',
    body: (
      <>
        <p>If you choose Google, Synapsed receives only your <strong>name, email address and profile picture</strong>, through the basic <code>openid</code>, <code>email</code> and <code>profile</code> permissions. They are used to create and sign you in to your Synapsed account and to show your name in the app. Synapsed does not read your Gmail, Drive, contacts, calendar or any other Google data, does not share this information with anyone else, does not use it for advertising, and does not use it to train models.</p>
        <p className="mt-2">The sign-in itself runs on our authentication service, Neon Auth, which is why Google may show a Neon address on its consent screen. To stop Synapsed using your Google details, delete your account (see below); you can also remove Synapsed under “Third-party apps and services” in your Google Account.</p>
      </>
    ),
  },
  {
    id: 'pii',
    title: 'Personal details in your research',
    body: (
      <p>Before text is stored or sent to an AI model, Synapsed replaces names, email addresses and phone numbers it finds with placeholders such as <code>&lt;PERSON&gt;</code>. This is automatic detection and is not perfect, and for languages other than English and Malay only emails and phone numbers are caught. Uploads in those languages are marked so you can review them before approving. Please do not upload research you have no right to use.</p>
    ),
  },
  {
    id: 'who',
    title: 'Who handles your data',
    body: (
      <>
        <p>Synapsed uses these services to run. Each receives only what it needs for its job.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead>
              <tr className="text-xs text-muted">
                <th scope="col" className="py-1.5 pr-3 font-medium">Service</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">What it does</th>
                <th scope="col" className="py-1.5 font-medium">What it receives</th>
              </tr>
            </thead>
            <tbody className="align-top">
              {[
                ['Neon', 'Database, sign-in and file storage', 'Everything Synapsed stores'],
                ['Vercel', 'Hosts the website and the API', 'Requests to the app'],
                ['Groq, Google (Gemini), AI Singapore (SEA-LION)', 'AI models that transcribe audio, analyse research, answer chat questions and write PRDs', 'The scrubbed text or audio being processed, one request at a time'],
                ['Your own AI endpoint, only if a workspace owner sets one', 'Replaces the AI models above for that workspace', 'The same scrubbed text, images or audio, sent to the address the owner chose'],
                ['Google', 'Sign in with Google, and the sender of sign-in emails', 'Your email address and basic profile'],
                ['Atlassian', 'Jira, only if you connect it', 'The PRD you choose to send, as an issue'],
                ['Notion', 'Notion, only if you connect it', 'The PRD or executive report you choose to send, as a page'],
              ].map(([service, job, data]) => (
                <tr key={service} className="border-t border-line">
                  <th scope="row" className="py-2 pr-3 font-medium text-ink">{service}</th>
                  <td className="py-2 pr-3">{job}</td>
                  <td className="py-2">{data}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3">Synapsed does not sell your data, does not show advertising, and does not train models of its own on your research. The AI providers above run on their own terms, and some free plans allow a provider to use submitted text to improve its services; Synapsed has no control over that, so keep material you could not share with them out of your uploads.</p>
      </>
    ),
  },
  {
    id: 'keep',
    title: 'How long it is kept, and how to delete it',
    body: (
      <p>Your data is kept until you delete it. An owner or PM can delete a campaign, which removes its sources, insights, themes, roadmap, PRDs and stored files. An owner can delete a whole workspace. Disconnecting Jira in Settings deletes the stored tokens; to also remove Synapsed&apos;s access from your side, remove it under connected apps in your Atlassian account. To delete your account, or to ask what is held about you, use the contact below.</p>
    ),
  },
  {
    id: 'security',
    title: 'Security',
    body: (
      <p>Every request is checked against the signed-in user, and the database only returns rows from workspaces the user belongs to. Connections use HTTPS. No system is perfectly secure, so keep sensitive material out of what you upload.</p>
    ),
  },
  {
    id: 'contact',
    title: 'Contact',
    body: (
      <p>Questions or deletion requests: open an issue at <a className="text-accent hover:underline" href={ISSUES_URL}>github.com/PravinRaj01/Synapsed/issues</a>. If this policy changes, the date at the top changes with it.</p>
    ),
  },
]

export const TERMS: LegalSection[] = [
  {
    id: 'use',
    title: 'Using Synapsed',
    body: (
      <p>Synapsed helps product teams turn customer research into themes, a prioritised roadmap and product requirement documents. You may use it for your own research and your own team&apos;s work. You are responsible for what you upload: only add material you have the right to use, and do not use Synapsed to break the law or to harm anyone.</p>
    ),
  },
  {
    id: 'accounts',
    title: 'Accounts and workspaces',
    body: (
      <p>Keep your sign-in details to yourself. A workspace&apos;s owner decides who joins it and with what role; owners and PMs can change its setup, connect integrations and delete campaigns. Anything you add to a workspace can be seen by its members.</p>
    ),
  },
  {
    id: 'ai',
    title: 'AI output',
    body: (
      <p>Insights, themes, scores, personas, forecasts and PRDs are written with the help of AI models and with simple calculations. Quotes are checked against your source text, but a check that a quote exists does not prove it supports the conclusion drawn from it. Forecasts and what-if results are estimates, not predictions. Review the evidence before you decide anything important.</p>
    ),
  },
  {
    id: 'fair',
    title: 'Fair use and limits',
    body: (
      <p>Synapsed runs on free tiers of several services, so each account has rate limits and size limits, and some features can be briefly unavailable. Please do not try to bypass the limits, probe other people&apos;s workspaces, or overload the service.</p>
    ),
  },
  {
    id: 'demo',
    title: 'Demo data',
    body: (
      <p>The demo sandbox and sample files contain invented customers, quotes and numbers. They are for trying the app and do not describe any real company or person.</p>
    ),
  },
  {
    id: 'warranty',
    title: 'No warranty, and changes',
    body: (
      <p>Synapsed is provided as it is, without a promise that it will always be available or free of errors, and without liability for decisions made with it. It is a project under active development: features can change or be removed, and these terms can change with the date at the top. Your data is handled as described in the <Link className="text-accent hover:underline" to="/privacy">privacy policy</Link>.</p>
    ),
  },
  {
    id: 'contact',
    title: 'Contact',
    body: (
      <p>Questions about these terms: open an issue at <a className="text-accent hover:underline" href={ISSUES_URL}>github.com/PravinRaj01/Synapsed/issues</a>.</p>
    ),
  },
]
