// What a test imports by the package's published names: the sources, as every
// other test of the repository imports them, and never `dist/`, which may be
// missing before a build or older than the sources after a change. The site's
// pages, which run the built package, map the names to `dist/` in a
// configuration of their own (`site/vite.config.ts`).

import { expect, it } from 'vitest';
import * as mock from 'open-seatmap/mock';
import * as picker from 'open-seatmap/picker';
import * as mockSource from '../src/mock/index.ts';
import * as pickerSource from '../src/picker/index.ts';

it('open-seatmap/picker and open-seatmap/mock are, in a test, the modules of src/', () => {
  expect(picker.createPicker).toBe(pickerSource.createPicker);
  expect(picker.createPickerStore).toBe(pickerSource.createPickerStore);
  expect(mock.createMockService).toBe(mockSource.createMockService);
});
