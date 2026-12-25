import { Composition, registerRoot } from 'remotion';
import { Demo, total } from './Demo';
registerRoot(() => <Composition id="Demo" component={Demo} width={1920} height={1080} fps={30} durationInFrames={total} />);
