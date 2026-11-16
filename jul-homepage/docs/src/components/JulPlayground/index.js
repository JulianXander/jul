import React, { lazy, Suspense } from 'react';
import BrowserOnly from '@docusaurus/BrowserOnly';
import styles from './styles.module.css';

/**
 * Editierbarer JUL-Code mit Prüfung und Ausführung im Browser. Monaco und der Compiler werden erst
 * geladen, wenn ein Playground auf der Seite steht. Bis dahin, und beim Rendern auf dem Server,
 * steht der Code statisch da.
 *
 * @param {{ files: string | import('./Playground').PlaygroundFile[] }} props files als JSON (aus
 *   dem Remark-Plugin) oder als Array
 */
export default function JulPlayground({ files }) {
	const parsedFiles = typeof files === 'string'
		? JSON.parse(files)
		: files;
	const fallback = <StaticFiles files={parsedFiles} />;
	return (
		<BrowserOnly fallback={fallback}>
			{() => (
				<Suspense fallback={fallback}>
					<Playground files={parsedFiles} />
				</Suspense>
			)}
		</BrowserOnly>
	);
}

const Playground = lazy(() => import('./Playground'));

function StaticFiles({ files }) {
	return (
		<div className={styles.playground}>
			{files.map(file => (
				<div key={file.name} className={styles.file}>
					{!file.hideName && <div className={styles.fileName}>{file.name}</div>}
					<pre className={styles.staticCode}>{file.code}</pre>
				</div>
			))}
		</div>
	);
}
