import { DocLink, Facts, Note } from '@/components/docs/DocBits'
import { Ul } from '@/components/public/Ul'
import type { DocGroup } from './types'

export const DECIDE: DocGroup = {
  id: 'decide',
  title: 'Decide',
  blurb: 'Read the problem space, know your customers, chart it, plan it and report it.',
  pages: [
    {
      slug: 'problem-space',
      title: 'Problem space',
      summary: 'See what customers struggle with, ranked, and open the quotes behind each theme.',
      sections: [
        {
          id: 'themes',
          title: 'The Themes view',
          body: (
            <>
              <p>Themes are ranked by business impact (<DocLink to="how-scores-work">how it is worked out</DocLink>). Each row shows the impact bar, mentions, sources, average severity and tone. Rank by business impact, mentions or severity with the control above the table.</p>
              <p className="mt-2">Open a theme to see what customers were trying to do, why it ranks where it does with numbers that add up, and their own words, each with a link to the source it came from.</p>
            </>
          ),
        },
        {
          id: 'heatmap',
          title: 'Who raises what',
          body: <p>Under the table, a heatmap counts pain points by theme and customer segment, with every count written out as a number, so you can see which groups raise which problems.</p>,
        },
        {
          id: 'pain-points',
          title: 'All pain points',
          body: <p>The second tab lists every pain point and request one by one. Search what customers said, and filter by theme, segment, severity, type or sentiment. The filters are kept in the address, so a filtered list can be shared. From an open theme, &ldquo;See all pain points in this theme&rdquo; opens the list already filtered.</p>,
        },
        {
          id: 'export',
          title: 'Export',
          body: <p>Beside the themes you can save the ranking as CSV or Markdown, or print it (the print dialog can save a PDF).</p>,
        },
      ],
    },
    {
      slug: 'personas',
      title: 'Personas',
      summary: 'Write a persona for each customer group from its own evidence, and talk to it.',
      sections: [
        {
          id: 'what',
          title: 'What a persona is here',
          body: <p>One persona per customer segment, written from that segment&rsquo;s own pain points and quotes. Personas are optional: nothing in Synapsed depends on them.</p>,
        },
        {
          id: 'use',
          title: 'Where they show up',
          body: (
            <Ul
              items={[
                <>In chat, where you can ask a persona a question.</>,
                <>In PRDs and on roadmap cards, as who the work helps.</>,
                <>In the executive report, under who is affected.</>,
              ]}
            />
          ),
        },
        {
          id: 'edit',
          title: 'Generating and editing',
          body: <p>Generate writes one for each segment that has evidence. Personas you add or edit by hand are never overwritten by a later Generate. Owners, PMs and researchers can generate, add, edit and delete personas.</p>,
        },
      ],
    },
    {
      slug: 'insights-studio',
      title: 'Insights Studio',
      summary: 'Build charts from plain words, arrange them into dashboards and share them.',
      sections: [
        {
          id: 'ask',
          title: 'Ask for a chart',
          body: <p>Type what you want to see in plain words. The model chooses from fixed lists (chart type, what to count, how to split) and never writes a query, so a chart is always a validated specification you can read and edit.</p>,
        },
        {
          id: 'filter',
          title: 'Filter and arrange',
          body: (
            <Ul
              items={[
                <>Filter every chart at once with the bar above them. Click a bar or slice to filter the others to it.</>,
                <>Drag and resize tiles, and open any chart full screen.</>,
                <>Your own arrangement is yours: everyone can arrange the Studio for themselves, including viewers.</>,
              ]}
            />
          ),
        },
        {
          id: 'tabs',
          title: 'Dashboards, versions and files',
          body: (
            <>
              <p>A campaign can hold up to 20 dashboards, shown as tabs. Saving a dashboard (owners and PMs) keeps its last 20 versions, and an identical save adds nothing. Open the versions list to look back or restore one.</p>
              <p className="mt-2">Export a dashboard as a <code>.synds</code> file and import it into another campaign or workspace. Charts are matched by name on import, and anything that has no match is listed rather than silently dropped.</p>
            </>
          ),
        },
        {
          id: 'share',
          title: 'Sharing',
          body: <p>A dashboard can be shared as a read-only link that expires (1, 7, 30 or 90 days). Forecast tiles are not included, because forecasts are written on demand.</p>,
        },
      ],
    },
    {
      slug: 'roadmap-and-prds',
      title: 'Roadmap board and PRDs',
      summary: 'Plan what comes first on the board and turn a card into a PRD with its evidence.',
      sections: [
        {
          id: 'board',
          title: 'The board',
          body: <p>One card per theme, in Now, Next and Later, chosen by ICE (<DocLink to="how-scores-work">how it is worked out</DocLink>). Drag a card to another column, or use its Move to menu, which is the way for the keyboard and for a phone. Owners and PMs can move and edit cards.</p>,
        },
        {
          id: 'edit',
          title: 'Editing a card',
          body: <p>Open a card to change its title, description and the three scores. ICE and the matrix position follow your changes. A card also shows which of your customer groups raised the theme, when personas exist for them.</p>,
        },
        {
          id: 'prd',
          title: 'Writing a PRD',
          body: (
            <>
              <p>Draft a PRD for any card. The model writes the document; the evidence section is built from the stored quotes by the program, not written by the model, so every quote is real. Owners, PMs and researchers can draft and delete PRDs.</p>
              <p className="mt-2">Download it, or send it to Jira or Notion (<DocLink to="jira-and-notion">Jira and Notion</DocLink>).</p>
            </>
          ),
        },
      ],
    },
    {
      slug: 'executive-report',
      title: 'Executive report and share links',
      summary: 'Give stakeholders one page: how healthy the feedback is, what to do first and why.',
      sections: [
        {
          id: 'contents',
          title: 'What is on the page',
          body: (
            <Ul
              items={[
                <>The health score with its working (<DocLink to="how-scores-work">how it is worked out</DocLink>).</>,
                <>The numbers: approved sources, pain points and requests, themes, critical ones, feature requests and segments.</>,
                <>A written summary. A model writes it from the figures on the page, and any figure it states is checked against them.</>,
                <>What customers raise most, each with a recommendation and the evidence behind it.</>,
                <>Who is affected, the priority matrix, and Now, next, later.</>,
              ]}
            />
          ),
        },
        {
          id: 'refresh',
          title: 'Keeping it current',
          body: <p>The numbers rebuild every time you open the page. The summary is rewritten only when the facts change, or when an owner or PM presses Refresh.</p>,
        },
        {
          id: 'share',
          title: 'Saving and sharing',
          body: (
            <>
              <p>Download it as a PDF, print it, or send it to Notion. A share link gives anyone a read-only copy without an account. You choose how long it lasts (1, 7, 30 or 90 days, 30 by default), and you can revoke it. Only the link&rsquo;s fingerprint is stored.</p>
              <Note title="Who can share">Owners and PMs can share and refresh. Everyone in the workspace can read.</Note>
            </>
          ),
        },
        {
          id: 'summary',
          title: 'At a glance',
          body: (
            <Facts
              head={['Action', 'Who']}
              rows={[
                ['Read the report', 'Everyone in the workspace'],
                ['Refresh, share, send to Notion', 'Owners and PMs'],
              ]}
            />
          ),
        },
      ],
    },
  ],
}

export const EXPERIMENT: DocGroup = {
  id: 'experiment',
  title: 'Experiment',
  blurb: 'Build your own analysis, and look ahead.',
  pages: [
    {
      slug: 'workflow-builder',
      title: 'Workflow builder',
      summary: 'Join steps on a canvas to analyse your sources your way, and see the result in each step.',
      sections: [
        {
          id: 'canvas',
          title: 'The canvas',
          body: <p>Drag steps from the palette and join them. A step takes the output of the one before it: choose which sources to look at, narrow them, analyse them, then see the ranked themes, a chart, the roadmap, a forecast or a what-if right inside the step. Press Run and each step shows its progress and its result.</p>,
        },
        {
          id: 'tabs',
          title: 'Workflows, versions and files',
          body: <p>A campaign can hold up to 20 workflows as tabs. Saving keeps the last 20 versions, and Start again keeps a version first. Export a workflow as a <code>.synfl</code> file and import it elsewhere; sources, segments and themes are matched by name, and anything with no match is reported.</p>,
        },
        {
          id: 'who',
          title: 'Who can change it',
          body: <p>Owners and PMs can edit and save. Others see the page marked &ldquo;Look only&rdquo;: they can open nodes, read results and export a file.</p>,
        },
        {
          id: 'history',
          title: 'Run history',
          body: <p>Every run of the main analysis is stored step by step, so you can replay a past run.</p>,
        },
      ],
    },
    {
      slug: 'scenario',
      title: 'Scenario',
      summary: 'Forecast where a theme is heading and test a what-if, knowing both are estimates.',
      sections: [
        {
          id: 'forecast',
          title: 'Forecast',
          body: <p>A weekly trend with an interval and a note. It refuses to run on fewer than 4 complete weeks of data, rather than draw a line from too little.</p>,
        },
        {
          id: 'whatif',
          title: 'What if',
          body: <p>Change how much a customer group counts, or add insights, and see how the ranking would move. Nothing is saved.</p>,
        },
        {
          id: 'changed',
          title: 'What changed lately',
          body: <p>Themes whose mentions or severity jumped this week are listed. A theme is only flagged when there are at least two earlier weeks to compare against.</p>,
        },
      ],
    },
  ],
}
