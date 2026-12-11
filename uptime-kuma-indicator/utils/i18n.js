import Gettext from 'gettext';

// Shared by the shell and the preferences process, so neither process' own
// extension module can be imported here. Both bind this domain on load.
export const { gettext: _, ngettext } = Gettext.domain('uptime-kuma-indicator');
