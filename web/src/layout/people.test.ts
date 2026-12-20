import { expect, it } from 'vitest';

import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { FsStore } from '../store/fs-store';
import { ProcessStore } from '../store/processes';
import { columns, dir, file, process } from '../store/testing';
import { BLOCKS, sortPeople, type Home } from './people';

it('sends everyone to where their program is, and the others to a block', () => {
  const files = new FsStore();
  files.applyCreates(columns([dir(1, 0), file(2, 1)]));
  const processes = new ProcessStore();
  processes.apply(
    [
      process(10, { program: 2 }),
      process(11, { program: 2, flags: ProcessFlags.ProgramDeleted }), // it has another name there
      process(12, { flags: ProcessFlags.KernelThread }),
      process(13, { flags: ProcessFlags.Hidden }),
      process(14, { flags: ProcessFlags.ProgramDeleted }),
      process(15),
      process(16, { program: 99 }), // a file the browser hasn't heard of
      process(17, { cgroup: '/user.slice/libpod-ab12.scope/container' }),
      process(18, { cgroup: '/app.slice/app-flatpak-org.example.App-7.scope' }),
    ],
    null,
    null,
  );
  expect(sortPeople(processes, files)).toEqual(
    new Map<Home | undefined, number[]>([
      [files.indexOf(2), [10, 11]],
      [BLOCKS.staff, [12]],
      [BLOCKS.hidden, [13]],
      [BLOCKS.homeless, [14]],
      [BLOCKS.foreign, [15, 16]],
      ['containers/ab12', [17]],
      ['flatpak/org.example.App', [18]],
    ]),
  );
});
