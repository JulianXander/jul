import { expect } from 'chai';
import { ImportedDependency } from 'jul-compiler/out/syntax-tree.js';
import { DependencyGraph } from './dependency-graph.js';

function toDependencies(paths: string[]): ImportedDependency[] {
	return paths.map(path => ({
		fullPath: path,
		source: { startRowIndex: 0, startColumnIndex: 0, endRowIndex: 0, endColumnIndex: 0 },
	}));
}

function createGraph(imports: { [path: string]: string[]; }): DependencyGraph {
	const graph = new DependencyGraph();
	Object.entries(imports).forEach(([path, paths]) => graph.register(path, toDependencies(paths)));
	return graph;
}

describe('DependencyGraph', () => {
	it('findet direkte und transitive Importeure', () => {
		const graph = createGraph({ 'a.jul': ['b.jul'], 'b.jul': ['c.jul'] });
		expect([...graph.getTransitiveDependents('c.jul')]).to.deep.equal(['b.jul', 'a.jul']);
	});

	it('endet bei einem Zyklus', () => {
		const graph = createGraph({ 'a.ts': ['b.ts'], 'b.ts': ['a.ts'] });
		expect([...graph.getTransitiveDependents('a.ts')]).to.deep.equal(['b.ts', 'a.ts']);
	});

	it('eine Datei ohne Importeur ist nicht aus JUL importiert', () => {
		expect(createGraph({}).isImportedFromJul('a.ts')).to.equal(false);
	});

	it('eine .ts-Datei, die nur .ts-Dateien importieren, ist nicht aus JUL importiert', () => {
		expect(createGraph({ 'a.ts': ['b.ts'], 'b.ts': ['a.ts'] }).isImportedFromJul('a.ts')).to.equal(false);
	});

	it('eine .ts-Datei ist auch über eine andere .ts-Datei aus JUL importiert', () => {
		const graph = createGraph({ 'main.jul': ['a.ts'], 'a.ts': ['b.ts'] });
		expect(graph.isImportedFromJul('b.ts')).to.equal(true);
	});

	it('fällt der letzte Import weg, ist die Datei nicht mehr aus JUL importiert', () => {
		const graph = createGraph({ 'main.jul': ['a.ts'] });
		graph.unregister('main.jul', toDependencies(['a.ts']));
		expect(graph.isImportedFromJul('a.ts')).to.equal(false);
	});
});
