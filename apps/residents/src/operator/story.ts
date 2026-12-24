import { resolve } from 'node:path';
import { print, type OperatorCommand } from './command';

/** `story` — the town's days as pages for people to read; reads the town, writes only to `--out`. */
export const storyCommand: OperatorCommand = {
  name: 'story',
  help: [
    '  story   --root DIR --out PAGES      (read-only: one page a resident by day, one a matter, one for every two people who had',
    "          dealings, from committed events and the residents' own words; start at PAGES/目录.md. Of several towns, each in a",
    '          folder of its own and what passed between them. No scores, no model)',
  ],
  async run({ root, values }) {
    if (values.out === undefined) throw new Error('story-needs-out');
    const { writeStory } = await import('../observation/story');
    const out = resolve(values.out);
    print({ out, story: writeStory({ root, out }) });
  },
};
