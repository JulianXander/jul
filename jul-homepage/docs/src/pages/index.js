import React from 'react';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';
import HomepageFeatures from '@site/src/components/HomepageFeatures';
import JulLogo from '@site/src/components/JulLogo';
import JulPlayground from '@site/src/components/JulPlayground';

import styles from './index.module.css';

const snippet = `# Ändere den Code, er wird sofort geprüft und ausgeführt.
isEven = (n: Integer) => n.modulo(2).equal(0)
describe = (n: Integer) :> Text =>
	n ?
		[isEven] => §gerade§
		[Not(isEven)] => §ungerade§
log([1 2 3].map((value) => describe(value)))
`;

export default function Home() {
	const { siteConfig } = useDocusaurusContext();
	return (
		<Layout description={siteConfig.tagline}>
			<header className={styles.hero}>
				<JulLogo className={styles.logo} />
				<p className={styles.tagline}>
					{siteConfig.tagline}
				</p>
				<p className={styles.subline}>
					Der Compiler prüft, was sonst Mensch oder LLM im Kopf behalten müsste.
				</p>
			</header>
			<main className={styles.main}>
				<HomepageFeatures />
				<div className={styles.buttons}>
					<Link className="button button--primary button--lg" to="/docs/tutorial/primitive-werte">
						Tutorial
					</Link>
					<Link className="button button--secondary button--outline button--lg" to="/docs/getting-started/quick-start">
						Schnellstart
					</Link>
					<Link className="button button--secondary button--outline button--lg" to="/docs/documentation/handbook">
						Handbuch
					</Link>
				</div>
				<JulPlayground files={[{
					name: 'main.jul',
					language: 'jul',
					code: snippet,
					readOnly: false,
					hideName: true,
				}]} />
			</main>
		</Layout>
	);
}
