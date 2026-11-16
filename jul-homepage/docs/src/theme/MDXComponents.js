import MDXComponents from '@theme-original/MDXComponents';
import JulPlayground from '@site/src/components/JulPlayground';

// JulPlayground ohne Import in jeder Seite: Das Remark-Plugin erzeugt ihn aus ```jul live.
export default {
	...MDXComponents,
	JulPlayground: JulPlayground,
};
