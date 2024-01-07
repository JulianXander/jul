import React from 'react';
import clsx from 'clsx';
import styles from './styles.module.css';

const FeatureList = [
  // TODO svgs austauschen
  {
    title: 'Einfach',
    Svg: require('@site/static/img/undraw_docusaurus_mountain.svg').default,
    description: (
      <>
        Minimale Syntax, klare Namen, transparente Logik.
        Ohne Tretminen oder magische Blackboxes.
      </>
    ),
  },
  {
    title: 'Stabil',
    Svg: require('@site/static/img/undraw_docusaurus_tree.svg').default,
    description: (
      <>
        Keine unerwarteten Laufzeitfehler durch Laufzeit-Typsicherheit
        und Fehler als Rückgabewerte.
      </>
    ),
  },
  {
    title: 'Mächtig',
    Svg: require('@site/static/img/undraw_docusaurus_react.svg').default,
    description: (
      <>
        Baue auf dem riesigen JavaScript Ökosystem auf mit nativen TypeScript oder JavaScript Importen.
        Nutze dein Vorwissen für eingebettetes HTML etc.
      </>
    ),
  },
];

function Feature({ Svg, title, description }) {
  return (
    <div className={clsx('col col--4')}>
      <div className="text--center">
        <Svg className={styles.featureSvg} role="img" />
      </div>
      <div className="text--center padding-horiz--md">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
    </div>
  );
}

export default function HomepageFeatures() {
  return (
    <section className={styles.features}>
      <div className="container">
        <div className="row">
          {FeatureList.map((props, idx) => (
            <Feature key={idx} {...props} />
          ))}
        </div>
      </div>
    </section>
  );
}
