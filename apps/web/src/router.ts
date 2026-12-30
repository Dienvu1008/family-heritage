import { useEffect, useState } from 'react';

/** Minimal hash router: "#/clans/<id>/persons/<pid>". Tokens in "#/invite/<t>" never reach the server. */
export function useRoute(): string[] {
  const parse = () => window.location.hash.replace(/^#\/?/, '').split('?')[0]!.split('/').filter(Boolean).map(decodeURIComponent);
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const go = (path: string) => { window.location.hash = '#' + path; };
export const href = (path: string) => '#' + path;
