import React from 'react';
import styles from './styles.module.css';

// https://www.svgrepo.com/
const FeatureList = [
	{
		title: 'Einfach',
		Svg: require('@site/static/img/paper-plane-svgrepo-com.svg').default,
		description: 'Wenige Regeln, keine Ausnahmen.',
	},
	{
		title: 'Stabil',
		Svg: require('@site/static/img/helmet-svgrepo-com.svg').default,
		description: 'Typsicher, Fehler als Werte, Tests eingebaut.',
	},
	{
		title: 'Mächtig',
		Svg: require('@site/static/img/skyline-3-svgrepo-com.svg').default,
		description: 'Programmierbare Typen, das ganze JavaScript-Ökosystem.',
	},
];

function Feature({ Svg, title, description }) {
	return (
		<div className={styles.feature}>
			<Svg className={styles.featureSvg} aria-hidden="true" />
			<h3>{title}</h3>
			<p>{description}</p>
		</div>
	);
}

export default function HomepageFeatures() {
	return (
		<section className={styles.features}>
			{FeatureList.map(props => (
				<Feature key={props.title} {...props} />
			))}
		</section>
	);
}
