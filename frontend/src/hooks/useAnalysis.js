import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { isFinished } from '../utils/format.js';

// Loads one analysis with its findings and agent timeline, and keeps refreshing
// every 1.5 seconds until the analysis has finished.
export function useAnalysis(id) {
  const [state, setState] = useState({ analysis: null, findings: [], steps: null, error: null, loading: true });
  const timer = useRef(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const [a, f, s] = await Promise.all([api.getAnalysis(id), api.getFindings(id), api.getSteps(id)]);
      if (!alive.current) return;
      setState({ analysis: a.data, findings: f.data, steps: s.data, error: null, loading: false });
      if (!isFinished(a.data.status)) timer.current = setTimeout(load, 1500);
    } catch (error) {
      if (alive.current) setState((s) => ({ ...s, error, loading: false }));
    }
  }, [id]);

  useEffect(() => {
    alive.current = true;
    setState({ analysis: null, findings: [], steps: null, error: null, loading: true });
    load();
    return () => { alive.current = false; clearTimeout(timer.current); };
  }, [load]);

  return { ...state, reload: load };
}
