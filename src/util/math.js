// 通用数学工具：跨模块共享，避免每个文件各写一份 clamp / lerp / smooth。

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const lerp = (a, b, t) => a + (b - a) * t;

/** 平滑阶跃：把 [0, 1] 映射到 [0, 1] 的 S 形曲线。 */
export const smooth = (x) => x * x * (3 - 2 * x);

/** 与 GLSL 的 smoothstep 相同（允许 a > b）。 */
export const smoothstep = (a, b, x) => smooth(clamp((x - a) / (b - a), 0, 1));
