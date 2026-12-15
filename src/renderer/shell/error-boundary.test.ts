// I16: an exception while rendering a view shows a message and Reload in that view; Reload draws it again.
import { describe, expect, it } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

describe('ErrorBoundary', () => {
  it('catches into state, and Reload clears it', () => {
    expect(ErrorBoundary.getDerivedStateFromError(new Error('boom'))).toEqual({ error: new Error('boom') });
    expect(ErrorBoundary.getDerivedStateFromError('text').error?.message).toBe('text');
    const b = new ErrorBoundary({ name: 'diagram' });
    let next: unknown = null;
    b.setState = ((s: unknown) => { next = s; }) as never;
    b.reload();
    expect(next).toEqual({ error: null });
  });
});
