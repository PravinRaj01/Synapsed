import { Facts, Note, Steps } from '@/components/docs/DocBits'
import { Ul } from '@/components/public/Ul'
import type { DocGroup } from './types'

export const TEAM: DocGroup = {
  id: 'team',
  title: 'Team',
  blurb: 'Who can do what, how people join, and how work leaves Synapsed.',
  pages: [
    {
      slug: 'roles-and-members',
      title: 'Roles and members',
      summary: 'Know what each role can do, and invite people into your workspace.',
      sections: [
        {
          id: 'roles',
          title: 'The four roles',
          body: (
            <>
              <Facts
                head={['Can', 'Owner', 'PM', 'Researcher', 'Viewer']}
                rows={[
                  ['Read everything, chat, own Studio layout, export files', 'Yes', 'Yes', 'Yes', 'Yes'],
                  ['Add, approve, reject and edit sources, run analysis, write personas and PRDs', 'Yes', 'Yes', 'Yes', 'No'],
                  ['Move or edit roadmap cards, save dashboards and workflows, share, refresh the executive report, send to Jira or Notion', 'Yes', 'Yes', 'No', 'No'],
                  ['Create campaigns, load the demo, change settings and connections, invite people, change or remove members', 'Yes', 'Yes', 'No', 'No'],
                  ['Change or remove an owner', 'Yes', 'No', 'No', 'No'],
                ]}
              />
              <p className="mt-2">The server checks the role on every action, and the screens hide the controls a role cannot use. A workspace always keeps one owner: the last owner cannot leave or be demoted.</p>
            </>
          ),
        },
        {
          id: 'invite',
          title: 'Inviting someone',
          body: (
            <Steps
              items={[
                { title: 'Open Settings, then Members', text: 'Owners and PMs see an invite form. Enter an email address and choose a role (PM, Researcher or Viewer).' },
                { title: 'Send the invite', text: <>The person gets an email with a link. If email is not set up on the server, the link is shown once so you can copy and send it yourself.</> },
                { title: 'They open the link', text: 'Signed out, they are asked to sign in (or sign up) with that address and brought back to the invite. Signed in, one button joins them.' },
              ]}
            />
          ),
        },
        {
          id: 'rules',
          title: 'What an invitation allows',
          body: (
            <Ul
              items={[
                <>The link works once and lasts 7 days. Only a fingerprint of it is stored.</>,
                <>It only works for the address it was sent to, and that address must be verified.</>,
                <>Sending again to the same address replaces the earlier invite; withdrawing it ends it.</>,
                <>If you already have an invitation waiting, the dashboard shows it when you sign in.</>,
              ]}
            />
          ),
        },
        {
          id: 'manage',
          title: 'Changing and removing members',
          body: <p>Owners and PMs change roles and remove members from the Members page. A PM cannot change or remove an owner. Your own role shows as a label, with a Leave button instead of a dropdown.</p>,
        },
      ],
    },
    {
      slug: 'jira-and-notion',
      title: 'Jira and Notion',
      summary: 'Send a PRD to Jira or Notion, and the report to Notion, from your own account.',
      sections: [
        {
          id: 'connect',
          title: 'Connecting',
          body: <p>An owner or PM connects Jira or Notion for the workspace in Settings, Integrations, with that service&rsquo;s own sign-in. For Jira you then choose a project and an issue type; for Notion, the page to send to. You can disconnect at any time.</p>,
        },
        {
          id: 'send',
          title: 'Sending',
          body: <p>From a PRD, send it to Jira as an issue or to Notion as a page. The executive report can go to Notion too. Owners and PMs can send; researchers and viewers cannot.</p>,
        },
        {
          id: 'stored',
          title: 'What is kept',
          body: (
            <Note title="Tokens are encrypted">
              Access tokens are encrypted in the database and never shown in the app. Synapsed does not store your Jira or Notion password, and keeps only the issue key or page address of what it sent.
            </Note>
          ),
        },
        {
          id: 'self-hosted',
          title: 'Running your own server',
          body: <p>Each connection needs an OAuth app registered by whoever runs the server. The repository&rsquo;s deployment guide has the steps.</p>,
        },
      ],
    },
    {
      slug: 'own-ai-models',
      title: 'Your own AI models',
      summary: 'Send a workspace’s model calls to an OpenAI-compatible endpoint you run or rent.',
      sections: [
        {
          id: 'what',
          title: 'What changes',
          body: <p>By default the shared models (Groq, Gemini and SEA-LION) answer for every workspace. An owner can point a workspace at its own endpoint instead: any API that speaks the OpenAI chat-completions and embeddings format. Chat, analysis, PRDs, personas, the executive report and embeddings then go to that endpoint only. Everyone in the workspace gets a notification when the models change.</p>,
        },
        {
          id: 'switch',
          title: 'Switching',
          body: (
            <Steps
              items={[
                { title: 'Open Settings, then AI models', text: 'Owners see a form. Enter the address, the API key, a chat model and an embedding model.' },
                { title: 'Test the connection', text: 'Synapsed checks that the endpoint answers, replies in JSON, calls tools and gives embeddings of 768 numbers. Image reading and transcription are tested too if you turn them on.' },
                { title: 'Switch', text: 'Every source and pain point is re-read with your embedding model. Chat, search and analysis pause until that finishes, usually a few minutes. Anyone in the workspace who has Settings, Chat or the Vault open keeps it moving; if it stops, an owner continues it from Settings.' },
              ]}
            />
          ),
        },
        {
          id: 'needs',
          title: 'What the endpoint needs',
          body: (
            <Ul
              items={[
                'An https address that can be reached from the internet. Private networks and local addresses are refused.',
                'A chat model that supports tool calls.',
                <>An embedding model that gives 768 numbers, or accepts a <code>dimensions</code> setting.</>,
                'Optionally, a chat model that reads images and a transcription model for audio and video. Without them those uploads are refused, not sent elsewhere.',
              ]}
            />
          ),
        },
        {
          id: 'privacy',
          title: 'Privacy and failures',
          body: (
            <Note title="No silent fallback">
              Your research is still stored in Synapsed and scrubbed before it is sent to your endpoint. The API key is encrypted, and only its last four characters are shown again. If your endpoint does not answer, Synapsed says so and does not use the shared models instead.
            </Note>
          ),
        },
      ],
    },
    {
      slug: 'notifications-and-email',
      title: 'Notifications and the weekly email',
      summary: 'Control what Synapsed tells you, and when.',
      sections: [
        {
          id: 'bell',
          title: 'The bell',
          body: (
            <>
              <p>After each analysis Synapsed adds notifications to the campaign: themes whose mentions or severity jumped, and sources waiting for your review. Each is announced once.</p>
              <p className="mt-2">Mark all read clears the count for you. Clear all hides the current list for you. Neither affects your teammates, who see their own state.</p>
            </>
          ),
        },
        {
          id: 'email',
          title: 'The weekly email',
          body: <p>Off until you turn it on in Settings, Notifications. It is sent on Mondays and every email has an unsubscribe link. If the server has no mailbox set up, nothing is sent.</p>,
        },
        {
          id: 'also',
          title: 'See also',
          body: <p>The dashboard&rsquo;s &ldquo;What changed this week&rdquo; shows the same changes.</p>,
        },
      ],
    },
  ],
}
