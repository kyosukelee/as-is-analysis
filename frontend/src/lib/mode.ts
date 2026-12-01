// `vite build --mode demo` で作ったときだけ true。デモ版はブラウザの中だけで動く
export const DEMO = import.meta.env.MODE === 'demo';
