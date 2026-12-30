import { useEffect, useRef } from 'react';
import { pushEscapeLayer } from './escape-stack';

/** Closes this layer on Escape while `active`; the latest callback is always used. */
export function useEscape(close: () => void, active = true) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => (active ? pushEscapeLayer(() => latest.current()) : undefined), [active]);
}
