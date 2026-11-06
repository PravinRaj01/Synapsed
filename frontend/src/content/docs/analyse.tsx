import { DocLink, Facts, Note } from '@/components/docs/DocBits'
import { Ul } from '@/components/public/Ul'
import type { DocGroup } from './types'

export const ANALYSE: DocGroup = {
  id: 'analyse',
  title: 'Analyse',
  blurb: 'How the analysis runs, how themes form, and how every number is worked out.',
  pages: [
    {
      slug: 'running-the-analysis',
      title: 'Running the analysis',
      summary: 'Run the analysis on your approved sources and follow what it is doing.',
      sections: [
        {
          id: 'run',
          title: 'Start a run',
          body: <p>In the Vault, press Run analysis. It reads the approved sources that have not been analysed yet. Owners, PMs and researchers can run it.</p>,
        },
        {
          id: 'batches',
          title: 'Batches and progress',
          body: (
            <>
              <p>A run handles one batch of sources (10 by default) and streams its steps as they happen. When the batch ends, the summary says how many sources are still waiting and the page asks for the next batch, until none remain. A large backlog therefore takes several batches.</p>
              <p className="mt-2">The limit is deliberate: it keeps each request within what the hosting and the free model plans allow.</p>
            </>
          ),
        },
        {
          id: 'steps',
          title: 'What happens inside',
          body: (
            <Ul
              items={[
                <>It reads each source and pulls out pain points and requests with a supporting quote, checking every quote against the stored text.</>,
                <>It groups them into themes, names the themes, scores them and builds a roadmap. See <DocLink to="how-themes-are-made">How themes are made</DocLink>.</>,
                <>Every step is stored, so a past run can be replayed in the Laboratory.</>,
              ]}
            />
          ),
        },
        {
          id: 'again',
          title: 'Analysing a source again',
          body: <p>&ldquo;Analyse again&rdquo; on a source forgets what was read from it, so the next run reads it afresh. It is for owners and PMs, because it changes results the roadmap may rest on.</p>,
        },
      ],
    },
    {
      slug: 'how-themes-are-made',
      title: 'How themes are made',
      summary: 'Understand why two pain points land in the same theme, and how themes get their names.',
      sections: [
        {
          id: 'group',
          title: 'Grouping',
          body: (
            <Ul
              items={[
                <>A pain point that is very similar to an existing theme joins it.</>,
                <>One that is clearly different starts a new theme.</>,
                <>For the unclear middle, a small agent looks at the nearest themes and decides. If it runs out of steps, or every model provider fails, a plain similarity rule decides instead.</>,
              ]}
            />
          ),
        },
        {
          id: 'names',
          title: 'Naming',
          body: <p>A theme is named by the model from its pain points. A name that stops mid-sentence is rejected and asked for again, and if that fails the name is built from the first pain point&rsquo;s opening clause, so a theme never ends on a word like &ldquo;in&rdquo; or &ldquo;and&rdquo;.</p>,
        },
        {
          id: 'search',
          title: 'Search and matching',
          body: <p>Meaning is compared with embeddings, which blur feature names and short Malay words. Search therefore also matches keywords, in the passage text and in the source title, and merges the two lists. Only words that are rare in your campaign are matched by keyword: a common word such as &ldquo;install&rdquo; would match almost every passage and push the right source down, so when nothing in the question is specific, meaning decides alone. If the question can&rsquo;t be embedded (for example the embedding service is down), search falls back to keywords only instead of failing. Chat shows how each passage it read was found: by meaning, by keywords, or both.</p>,
        },
      ],
    },
    {
      slug: 'how-scores-work',
      title: 'How scores work',
      summary: 'Read every number in Synapsed and know what it is made of.',
      sections: [
        {
          id: 'impact',
          title: 'Business impact',
          body: (
            <>
              <p>Each pain point has a severity from 1 to 5 (1 is a minor annoyance, 5 blocks work or risks losing the customer). A theme adds up <strong>severity times its segment&rsquo;s weight</strong> over its pain points, and the totals are scaled so the strongest theme is 100.</p>
              <p className="mt-2">A pain point with no segment counts with a weight of 1. Changing a segment&rsquo;s weight in Settings updates every score. The default weights for the tiers are 3 for Enterprise, 2 for Mid-market and 1 for Free.</p>
            </>
          ),
        },
        {
          id: 'ice',
          title: 'ICE and the roadmap columns',
          body: (
            <>
              <Facts
                head={['Part', 'Out of 10', 'Where it comes from']}
                rows={[
                  ['Impact', '1 to 10', 'The theme’s business impact divided by 10, rounded'],
                  ['Confidence', '1 to 10', 'Up to 4 points for how many different sources (5 or more is the top), up to 3 for how many mentions (10 or more), up to 3 for how closely the pain points agree'],
                  ['Ease', '1 to 10', 'A rough estimate by the model when the card is made: 1 is a long project, 10 a small fix. You can change it'],
                ]}
              />
              <p className="mt-2"><strong>ICE</strong> is impact times confidence times ease. Cards are split into Now, Next and Later by thirds of ICE, highest first.</p>
            </>
          ),
        },
        {
          id: 'health',
          title: 'The health score',
          body: <p>On the executive report, 100 minus the severity-weighted share of negative pain points. Every pain point counts once, and a negative one counts its severity out of 5 against the score. 75 or more is Healthy, 50 or more Needs attention, below that At risk. The report shows its working.</p>,
        },
        {
          id: 'matrix',
          title: 'The priority matrix',
          body: <p>Each card is placed by impact and ease, where 6 or more counts as high. High impact and easy is a quick win, high impact and harder a big bet, low impact and easy a fill-in, and low impact and harder a money pit.</p>,
        },
        {
          id: 'plain',
          title: 'Plain arithmetic',
          body: (
            <Note title="No model in the numbers">
              The model writes language: names, summaries and drafts. Impact, ICE, the health score, forecasts and anomalies are computed by plain code, and any summary that states a figure not in the data is dropped.
            </Note>
          ),
        },
      ],
    },
  ],
}
