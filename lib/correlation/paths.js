export function classifyPairHops(typingPairs, locationMatrix, patientIndex, maximumHops, tolerance) {
	const graph = makeContactGraph({ pairs: typingPairs }, locationMatrix, patientIndex);
	const twoEdgeCache = new Map();
	const hopByPair = new Map();
	for (const [key, { a, b, distance }] of typingPairs) {
		let hop = -1;
		if (graph[a].has(b)) hop = 0;
		else {
			const low = distance - tolerance;
			const high = distance + tolerance;
			if (maximumHops >= 1 && hasTwoEdgePath(a, b, graph, low, high)) hop = 1;
			else if (maximumHops >= 2 && hasThreeEdgePath(a, b, graph, twoEdgeCache, low, high)) hop = 2;
			else if (maximumHops >= 3 && hasFourEdgePath(a, b, graph, twoEdgeCache, low, high)) hop = 3;
		}
		if (hop >= 0) hopByPair.set(key, hop);
	}
	return hopByPair;
}

export function makeContactGraph(typingMatrix, locationMatrix, patientIndex) {
	const graph = Array.from({ length: patientIndex.size }, () => new Map());
	for (const [key, pair] of typingMatrix.pairs) {
		if (!locationMatrix.pairs.has(key)) continue;
		graph[pair.a].set(pair.b, pair.distance);
		graph[pair.b].set(pair.a, pair.distance);
	}
	return graph;
}

function lowerBound(values, target) {
	let low = 0;
	let high = values.length;
	while (low < high) {
		const middle = (low + high) >>> 1;
		if (values[middle] < target) low = middle + 1;
		else high = middle;
	}
	return low;
}

function makeTwoEdgeIndex(source, graph) {
	const pathsByEnd = new Map();
	for (const [first, firstWeight] of graph[source]) {
		for (const [end, secondWeight] of graph[first]) {
			if (end === source) continue;
			const sum = firstWeight + secondWeight;
			let sums = pathsByEnd.get(end);
			if (!sums) pathsByEnd.set(end, sums = new Map());
			let vias = sums.get(sum);
			if (!vias) sums.set(sum, vias = []);
			vias.push(first);
		}
	}
	let joinCost = 0;
	const byEnd = new Map();
	for (const [end, sumsByValue] of pathsByEnd) {
		const sums = [...sumsByValue.keys()].sort((a, b) => a - b);
		const pathCount = [...sumsByValue.values()].reduce((total, vias) => total + vias.length, 0);
		joinCost += (graph[end]?.size ?? 0) * pathCount;
		byEnd.set(end, { sums, viasBySum: sumsByValue });
	}
	return { byEnd, joinCost };
}

function getTwoEdgeIndex(source, graph, cache) {
	if (!cache.has(source)) cache.set(source, makeTwoEdgeIndex(source, graph));
	return cache.get(source);
}

export function hasTwoEdgePath(source, target, graph, low, high) {
	const startNeighbors = graph[source];
	const endNeighbors = graph[target];
	const [smaller, other] = startNeighbors.size <= endNeighbors.size
		? [startNeighbors, target]
		: [endNeighbors, source];
	for (const [middle, firstWeight] of smaller) {
		const secondWeight = graph[middle].get(other);
		if (secondWeight !== undefined && firstWeight + secondWeight >= low && firstWeight + secondWeight <= high) return true;
	}
	return false;
}

export function hasThreeEdgePath(source, target, graph, twoEdgeCache, low, high) {
	const indexFromSource = graph[source].size > graph[target].size;
	const root = indexFromSource ? source : target;
	const finalEndpoint = indexFromSource ? target : source;
	const index = getTwoEdgeIndex(root, graph, twoEdgeCache);
	for (const [end, finalWeight] of graph[finalEndpoint]) {
		const group = index.byEnd.get(end);
		if (!group) continue;
		const minPrefix = low - finalWeight;
		const maxPrefix = high - finalWeight;
		for (let position = lowerBound(group.sums, minPrefix); position < group.sums.length; position += 1) {
			const sum = group.sums[position];
			if (sum > maxPrefix) break;
			if (group.viasBySum.get(sum).some((via) => via !== finalEndpoint)) return true;
		}
	}
	return false;
}

export function hasFourEdgePath(source, target, graph, twoEdgeCache, low, high) {
	const sourceIndex = getTwoEdgeIndex(source, graph, twoEdgeCache);
	const targetIndex = getTwoEdgeIndex(target, graph, twoEdgeCache);
	const iterateSourceSide = sourceIndex.joinCost <= targetIndex.joinCost;
	const iterated = iterateSourceSide ? sourceIndex : targetIndex;
	const other = iterateSourceSide ? targetIndex : sourceIndex;
	for (const [middle, firstGroup] of iterated.byEnd) {
		const secondGroup = other.byEnd.get(middle);
		if (!secondGroup) continue;
		for (const firstSum of firstGroup.sums) {
			const minSecond = low - firstSum;
			const maxSecond = high - firstSum;
			for (let position = lowerBound(secondGroup.sums, minSecond); position < secondGroup.sums.length; position += 1) {
				const secondSum = secondGroup.sums[position];
				if (secondSum > maxSecond) break;
				const firstVias = firstGroup.viasBySum.get(firstSum);
				const secondVias = secondGroup.viasBySum.get(secondSum);
				for (const firstVia of firstVias) for (const secondVia of secondVias) {
					const sourceVia = iterateSourceSide ? firstVia : secondVia;
					const targetVia = iterateSourceSide ? secondVia : firstVia;
					if (sourceVia !== target && targetVia !== source && sourceVia !== targetVia) return true;
				}
			}
		}
	}
	return false;
}

