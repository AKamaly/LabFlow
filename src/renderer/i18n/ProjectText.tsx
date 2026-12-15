// Shows a panel label or dialog text through the open project's string table (`@key` texts).
import { useProjectText } from './project';

export function ProjectText({ text }: { text: string }): JSX.Element {
  return <>{useProjectText(text)}</>;
}
