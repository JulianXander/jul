import React, { useEffect, useId, useRef } from 'react';

/** Gemeinsame Bewegung der Animationen: langsam an den Umkehrpunkten. */
const easing = {
	calcMode: 'spline',
	keyTimes: '0;0.5;1',
	keySplines: '0.4 0 0.6 1;0.4 0 0.6 1',
	repeatCount: 'indefinite',
};

/**
 * Das Logo mit wanderndem Licht in der Glyphe. Die Farbe kommt aus currentColor. Mit „Bewegung
 * reduzieren“ im System steht das Licht still.
 *
 * @param {{ className?: string }} props
 */
export default function JulLogo({ className }) {
	// Eindeutige Ids für Filter und Clip-Pfad, falls das Logo mehrmals auf einer Seite steht.
	// useId liefert Doppelpunkte, die in url(#…) stören.
	const prefix = 'jul-logo-' + useId().replace(/[^\w-]/g, '');
	const ids = {
		shape: `${prefix}-shape`,
		wobble: `${prefix}-wobble`,
		bloom: `${prefix}-bloom`,
		ambient: `${prefix}-ambient`,
		clip: `${prefix}-clip`,
		light: `${prefix}-light`,
	};
	const svgRef = useRef(null);

	// SMIL-Animationen lassen sich nicht per CSS abschalten, nur über das SVG-Element.
	useEffect(() => {
		const query = window.matchMedia('(prefers-reduced-motion: reduce)');
		const update = () => {
			if (query.matches) {
				svgRef.current?.pauseAnimations();
			}
			else {
				svgRef.current?.unpauseAnimations();
			}
		};
		update();
		query.addEventListener('change', update);
		return () => query.removeEventListener('change', update);
	}, []);

	return (
		<svg
			ref={svgRef}
			className={className}
			// Die Glyphe reicht von y 1,3 bis 4,7, etwas Rand bleibt für den Schein.
			viewBox="0 1 6 4"
			role="img"
			aria-label="JUL"
			// Sonst beschneidet der Viewport den Bloom am Rand der Glyphe.
			overflow="visible"
		>
			<defs>
				<path
					id={ids.shape}
					d="M 0.9 3.4 A 0.4 0.4 0 0 0 1.7 3.4 L 1.7 1.3 L 2.6 1.3 L 2.6 3.4 A 1.3 1.3 0 0 1 0 3.4 M 1.7 1.3 L 2.6 1.3 L 2.6 3.4 A 0.4 0.4 0 0 0 3.4 3.4 L 3.4 1.3 L 4.3 1.3 L 4.3 3.4 A 1.3 1.3 0 0 1 1.7 3.4 M 4.3 1.3 L 4.3 3.4 A 0.4 0.4 0 0 0 4.7 3.8 L 6 3.8 L 6 4.7 L 4.7 4.7 A 1.3 1.3 0 0 1 3.4 3.4 L 3.4 1.3"
				/>
				{/* Rauschen als Lichttextur: Die Alpha-Zeile der Matrix leitet die Deckkraft aus dem
				    Rotkanal ab, Steigung 3 spreizt das flache Rauschen auf sichtbaren Kontrast. */}
				<filter
					id={ids.wobble}
					x="-100%"
					y="-150%"
					width="300%"
					height="400%"
					colorInterpolationFilters="sRGB"
				>
					<feTurbulence type="fractalNoise" baseFrequency="0.28" numOctaves="3" seed="5" result="noise" />
					{/* Verschoben statt skaliert: Eine Animation von baseFrequency würde um den Ursprung
					    zoomen und den oberen Rand des Logos dauerhaft gleich hell lassen. */}
					<feOffset in="noise" result="drift">
						<animate attributeName="dx" values="0;-3.4;0" dur="17s" {...easing} />
						<animate attributeName="dy" values="0;2.6;0" dur="11s" {...easing} />
					</feOffset>
					<feColorMatrix
						in="drift"
						type="matrix"
						values="0 0 0 0 1  0 0 0 0 0.93  0 0 0 0 0.62  3 0 0 0 -1.2"
					/>
				</filter>
				<filter id={ids.bloom} x="-100%" y="-100%" width="300%" height="300%">
					<feGaussianBlur stdDeviation="0.22" />
				</filter>
				<filter id={ids.ambient} x="-50%" y="-50%" width="200%" height="200%">
					<feGaussianBlur stdDeviation="0.3" />
				</filter>
				<clipPath id={ids.clip}>
					<use href={`#${ids.shape}`} />
				</clipPath>
				<g id={ids.light} clipPath={`url(#${ids.clip})`}>
					<rect x="0" y="1.3" width="6" height="3.4" filter={`url(#${ids.wobble})`}>
						<animate attributeName="opacity" values="0.35;0.8;0.35" dur="7s" {...easing} />
					</rect>
				</g>
			</defs>
			{/* Konstanter Grundschein um die ganze Form, unabhängig vom Pulsieren. */}
			<use href={`#${ids.shape}`} fill="currentColor" opacity="0.3" filter={`url(#${ids.ambient})`} />
			<use href={`#${ids.shape}`} fill="currentColor" fillOpacity="0.82" />
			{/* Der Filter sitzt außen und wirkt auf das schon beschnittene Licht: Der Bloom tritt
			    über die Glyphe hinaus. */}
			<use href={`#${ids.light}`} filter={`url(#${ids.bloom})`} />
			<use href={`#${ids.light}`} />
		</svg>
	);
}
