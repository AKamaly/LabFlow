import { ImageView } from './ImageView';
import type { ControlProps } from './types';

/** Panel adapter for the image indicator: shows the engine's image value. */
export function ImageControl({ item, value }: ControlProps): JSX.Element {
  const fit = item.props.fit === '1:1' ? '1:1' : 'fit';
  return <ImageView value={value as never} fit={fit as never} />;
}
