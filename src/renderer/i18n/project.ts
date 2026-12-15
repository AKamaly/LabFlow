// The open project's string table, read where panel labels and program dialogs are shown.
import { resolveProjectString } from '../../shared/i18n/project-strings';
import { useMirror } from '../store/mirror';
import { getLocale } from './index';

/** Resolves `@key` texts against the open project's string table, for the app's language. */
export function projectText(text: string): string {
  return resolveProjectString(text, useMirror.getState().project?.doc.strings, getLocale());
}

/** The same, as a hook, so a label re-renders when the project's table changes. */
export function useProjectText(text: string): string {
  const strings = useMirror((s) => s.project?.doc.strings);
  return resolveProjectString(text, strings, getLocale());
}
