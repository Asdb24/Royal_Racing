export { Reveal, type RevealProps, type RevealVariant } from './reveal';
export { SplitHeading, type SplitHeadingProps } from './split-heading';
export { Parallax, type ParallaxProps } from './parallax';
export { CountUp, type CountUpProps } from './count-up';
export { ScrollScene, type ScrollSceneProps } from './scroll-scene';
export {
  CourseScrollScene,
  type CourseSceneStep,
  type CourseScrollSceneProps,
} from './course-scroll-scene';
export { MotionRuntime } from './motion-runtime';
export { isMotionReduced, useMotionReduced } from './motion-pref';
export {
  MAX_PARALLAX_PX,
  MAX_SCROLL_SCENE_VH,
  MAX_STAGGER_ITEMS,
  clampParallaxOffset,
  clampScrollSceneHeight,
  clampStaggerIndex,
  computeScrollProgress,
  formatCountUpValue,
  joinHeadingLines,
  resolveActiveStep,
} from './motion-math';
