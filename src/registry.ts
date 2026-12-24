import { spawnSync } from 'node:child_process';

/** An edge or proxy can answer 200 with a page that is not the document. */
const namesVersion = (body: string, version: string): boolean => {
  try {
    return version in JSON.parse(body).versions;
  } catch {
    return false;
  }
};

/**
 * Whether installs can resolve this version now. It reads the abbreviated document `bun install`
 * resolves from: `npm view` reads the full one, which can name a version minutes before the
 * abbreviated one does.
 */
export const isServedByRegistry = (name: string, version: string): boolean => {
  const document = spawnSync(
    'curl',
    [
      '--silent',
      '--fail',
      '--max-time',
      '30',
      '--header',
      'Accept: application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*',
      `https://registry.npmjs.org/${name}`,
    ],
    { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 },
  );
  return document.status === 0 && namesVersion(document.stdout, version);
};
