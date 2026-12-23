import { expect, it } from 'vitest';

import { shortName } from './groups';

it('finds the name that people know in the name of a unit', () => {
  const names = {
    'app-gnome-org.mozilla.firefox-4711.scope': 'firefox',
    'app-flatpak-com.example.Player-88.scope': 'Player',
    'app-org.example.Terminal@0f3a.service': 'Terminal',
    'app-gnome-code-1234.scope': 'code',
    'org.gnome.Shell@wayland.service': 'Shell',
    'NetworkManager.service': 'NetworkManager',
    'user@1000.service': 'user@1000',
    'dbus-:1.2-org.example.Portal@0.service': 'Portal',
    'libpod-0123456789abcdef0123456789abcdef.scope': 'container 0123456789ab',
    'session-2.scope': 'session-2',
    '': '',
  };
  expect(Object.keys(names).map(shortName)).toEqual(Object.values(names));
});
