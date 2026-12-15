import { DocLink, Facts, Note, Steps } from '@/components/docs/DocBits'
import { Ul } from '@/components/public/Ul'
import type { DocGroup } from './types'

export const START: DocGroup = {
  id: 'getting-started',
  title: 'Getting started',
  blurb: 'What Synapsed is, and your first campaign from upload to roadmap.',
  pages: [
    {
      slug: 'what-is-synapsed',
      title: 'What Synapsed is',
      summary: 'Know what Synapsed does with your research, and what it deliberately leaves to you.',
      sections: [
        {
          id: 'what',
          title: 'What it does',
          body: (
            <>
              <p>Synapsed reads customer research (interviews, support tickets, survey answers, documents, audio) and finds what customers struggle with. It groups those problems into themes, ranks them by business impact, plans a roadmap from them and drafts PRDs, with the customer&rsquo;s own words behind every claim.</p>
              <p className="mt-2">It is built for product teams who have more feedback than time to read it.</p>
            </>
          ),
        },
        {
          id: 'evidence',
          title: 'Evidence on every claim',
          body: (
            <Ul
              items={[
                <>Every pain point carries a quote. The quote is checked against the stored text of the source, and one that is not really there is dropped.</>,
                <>A PRD&rsquo;s evidence section and a persona&rsquo;s quotes are real stored quotes attached by the program. The model only chooses which ones.</>,
                <>Numbers (impact, ICE, the health score, forecasts) are plain arithmetic, so the same data always gives the same numbers. See <DocLink to="how-scores-work">How scores work</DocLink>.</>,
              ]}
            />
          ),
        },
        {
          id: 'yours',
          title: 'What stays with you',
          body: (
            <Ul
              items={[
                <>Nothing is analysed until you approve it. New sources wait in a staging area first.</>,
                <>You decide which customer groups count for more, and you can edit any roadmap card&rsquo;s title, description and scores.</>,
                <>Estimates are labelled as estimates. A forecast refuses to run on too little data.</>,
              ]}
            />
          ),
        },
      ],
    },
    {
      slug: 'first-campaign',
      title: 'Your first campaign',
      summary: 'Go from an empty workspace to a ranked problem space in five steps.',
      sections: [
        {
          id: 'steps',
          title: 'The five steps',
          body: (
            <Steps
              items={[
                { title: 'Create a workspace and a campaign', text: <>A workspace is your company. A campaign is one research question, for example &ldquo;Why do people stop using the app after a month?&rdquo;. Add the customer groups you care about (such as Enterprise, Mid-market, Free) and how much each counts.</> },
                { title: 'Add sources, or load the demo', text: <>Upload files in the Vault, or choose &ldquo;Load the demo sandbox&rdquo; on the dashboard for a finished sample you can explore without uploading anything. See <DocLink to="adding-sources">Adding sources</DocLink>.</> },
                { title: 'Review and approve', text: <>Check the trust score and that names were scrubbed, then approve. Only approved sources are analysed. See <DocLink to="reviewing-sources">Reviewing and approving</DocLink>.</> },
                { title: 'Run the analysis', text: <>Press Run analysis in the Vault. It works in batches and shows its steps as it goes. See <DocLink to="running-the-analysis">Running the analysis</DocLink>.</> },
                { title: 'Read the problem space', text: <>Open Roadmap, then Problem space: your themes ranked by business impact, with the quotes under each. See <DocLink to="problem-space">Problem space</DocLink>.</> },
              ]}
            />
          ),
        },
        {
          id: 'next',
          title: 'What to do next',
          body: (
            <Ul
              items={[
                <>Plan on the <DocLink to="roadmap-and-prds">roadmap board</DocLink> and draft a PRD for a card.</>,
                <>Build charts in the <DocLink to="insights-studio">Insights Studio</DocLink>.</>,
                <>Invite your team in <DocLink to="roles-and-members">Settings, Members</DocLink>.</>,
              ]}
            />
          ),
        },
      ],
    },
    {
      slug: 'words',
      title: 'Words used in Synapsed',
      summary: 'Look up what each term means in Synapsed, in one place.',
      sections: [
        {
          id: 'terms',
          title: 'The terms',
          body: (
            <Facts
              head={['Term', 'What it means']}
              rows={[
                ['Workspace', 'Your company or team. It holds campaigns, members and connections.'],
                ['Campaign', 'One research question, with its sources, themes and roadmap.'],
                ['Source', 'One piece of research: an interview, ticket file, survey, document or web page.'],
                ['Pain point', 'One problem or request a customer mentions, pulled out of a source with their own words. A request for something new is marked as a feature request.'],
                ['Theme', 'A recurring problem: pain points from different customers that say the same thing, grouped under one name.'],
                ['Segment', 'A customer group, such as Enterprise or Free, with a weight for how much it counts.'],
                ['Business impact', 'How a theme ranks, from 0 to 100: severity times segment weight, added up and scaled so the strongest theme is 100.'],
                ['ICE', 'Impact times Confidence times Ease, each 1 to 10, for a roadmap card.'],
                ['Now, Next, Later', 'The roadmap columns, chosen by ICE.'],
                ['PRD', 'A product requirements document drafted from a card and its evidence.'],
                ['Health score', 'A 0 to 100 summary of how negative the feedback is, on the executive report.'],
              ]}
            />
          ),
        },
        {
          id: 'more',
          title: 'Where each is explained',
          body: <p>Scores are worked out in <DocLink to="how-scores-work">How scores work</DocLink>, themes in <DocLink to="how-themes-are-made">How themes are made</DocLink>.</p>,
        },
      ],
    },
  ],
}

export const COLLECT: DocGroup = {
  id: 'collect',
  title: 'Collect',
  blurb: 'Get research in, check it, and keep personal details out.',
  pages: [
    {
      slug: 'adding-sources',
      title: 'Adding sources',
      summary: 'Add research from files, the web, Hacker News or GitHub.',
      sections: [
        {
          id: 'files',
          title: 'Files',
          body: (
            <>
              <p>In the Vault, add text, Markdown, JSON, PDF, images, audio, CSV and Excel files. Images and scanned PDFs are read with OCR, and audio is transcribed. A file can be up to 50 MB by default.</p>
              <p className="mt-2">For a spreadsheet, choose the column that holds the text. If another column names the customer group, choose it too and each row is tagged with its segment.</p>
            </>
          ),
        },
        {
          id: 'web',
          title: 'Web, Hacker News and GitHub',
          body: (
            <Ul
              items={[
                <><strong>Web research:</strong> give a topic and Synapsed runs a search and reads up to 10 pages. It fetches on request only; it does not crawl.</>,
                <><strong>Hacker News threads and GitHub issues:</strong> add them as community sources from the Vault. Usernames are left out.</>,
              ]}
            />
          ),
        },
        {
          id: 'staging',
          title: 'Everything waits in staging',
          body: <p>Whatever you add lands in a staging area. Nothing is analysed until you approve it, which is your chance to check it first. See <DocLink to="reviewing-sources">Reviewing and approving</DocLink>.</p>,
        },
        {
          id: 'who',
          title: 'Who can add sources',
          body: <p>Owners, PMs and researchers. Viewers can read sources but not add them. See <DocLink to="roles-and-members">Roles and members</DocLink>.</p>,
        },
      ],
    },
    {
      slug: 'reviewing-sources',
      title: 'Reviewing and approving',
      summary: 'Decide which sources are good enough to analyse.',
      sections: [
        {
          id: 'trust',
          title: 'The trust score',
          body: <p>Each source gets a trust score from 0 to 100, with the reasons that lowered it, so a thin or noisy source stands out before it shapes your results.</p>,
        },
        {
          id: 'duplicates',
          title: 'Near-duplicates',
          body: <p>A source is flagged as a near-duplicate when most of its passages each have a close twin in one other approved source, which is what a re-upload or a lightly edited copy looks like. Two different interviews on the same topic are not flagged.</p>,
        },
        {
          id: 'approve',
          title: 'Approve or reject',
          body: (
            <>
              <p>Open a source to read it with the personal details already scrubbed, change its name or segment, then approve it. Approving embeds it so it can be searched and analysed. Reject what you do not want.</p>
              <p className="mt-2">You can approve several at once from the list.</p>
            </>
          ),
        },
        {
          id: 'languages',
          title: 'Other languages',
          body: <p>English and Malay are supported and tested. Sources in other languages are marked so you can review them before approving.</p>,
        },
      ],
    },
    {
      slug: 'privacy-and-scrubbing',
      title: 'Personal details and privacy',
      summary: 'Understand what is removed from your research and what is stored.',
      sections: [
        {
          id: 'scrub',
          title: 'What is removed',
          body: <p>Names, email addresses and phone numbers are replaced with placeholders such as <code>&lt;PERSON&gt;</code> before any text is stored or sent to a model. Names are found by a model that runs on the server, and emails and phone numbers by pattern.</p>,
        },
        {
          id: 'limits',
          title: 'What it cannot promise',
          body: (
            <Note title="Scrubbing is best effort">
              Some personal details can be missed, and in languages other than English and Malay only emails and phone numbers are caught. Look at a source before you approve it, and do not upload research you have no right to use.
            </Note>
          ),
        },
        {
          id: 'leaves',
          title: 'What leaves the server',
          body: <p>Scrubbed text goes to the model providers to be analysed or embedded. Images and scanned PDFs go to Gemini for OCR before scrubbing, because scrubbing needs text first, and audio goes to Groq for transcription. If an owner has set the workspace to use its own models, these calls go to that endpoint instead, and scanned PDFs are refused because the endpoint cannot read them. The privacy policy has the full list.</p>,
        },
      ],
    },
  ],
}
