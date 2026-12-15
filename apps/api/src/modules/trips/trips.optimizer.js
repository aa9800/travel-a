import { clamp, getTravelLeg, haversineDistanceKm, roundTo } from "../routing/travelEstimate.js";
import { reorderWithFallback, runTripOptimization } from "./realisticPipeline.js";
import {
  DEFAULT_DAY_END_MINUTE,
  DEFAULT_DAY_START_MINUTE,
  getDominantTransportType,
  hasValidCoordinates,
  isFixedDayStop,
  isLodgingStop,
  parseTimeToMinutes,
  splitDayStopsForRouting,
  toRouteAnchor,
} from "./tripRouteInputs.js";
import { buildRouteSegments, getRouteMetrics } from "./tripRouteSegments.js";

export { getTravelLeg, haversineDistanceKm } from "../routing/travelEstimate.js";

const WALK_CLUSTER_MAX_DISTANCE_KM = 0.7;
const WALK_CLUSTER_MAX_STOPS = 4;
function getCentroid(nodes) {
  return {
    lat: nodes.reduce((sum, node) => sum + node.lat, 0) / nodes.length,
    lng: nodes.reduce((sum, node) => sum + node.lng, 0) / nodes.length,
  };
}

function getLegCost(from, to, costGetter) {
  const leg = costGetter(from, to);
  const minutes = Number(leg?.rawMinutes ?? leg?.minutes ?? 0);
  const distanceKm = Number(leg?.distanceKm ?? 0);
  return minutes + distanceKm * 1e-4;
}

function scoreRoute(route, anchorStart, anchorEnd, costGetter) {
  if (route.length === 0) {
    return 0;
  }

  let total = 0;

  if (anchorStart) {
    total += getLegCost(anchorStart, route[0], costGetter);
  }

  for (let index = 0; index < route.length - 1; index += 1) {
    total += getLegCost(route[index], route[index + 1], costGetter);
  }

  if (anchorEnd) {
    total += getLegCost(route[route.length - 1], anchorEnd, costGetter);
  }

  return total;
}

function buildNearestNeighborSeed(nodes, startNode, anchorEnd, costGetter) {
  const remaining = nodes.filter((node) => String(node.id) !== String(startNode.id));
  const route = [startNode];

  while (remaining.length > 0) {
    const current = route[route.length - 1];
    let bestIndex = 0;
    let bestCost = Number.POSITIVE_INFINITY;

    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      let cost = getLegCost(current, candidate, costGetter);

      if (anchorEnd && remaining.length > 1) {
        cost -= getLegCost(candidate, anchorEnd, costGetter) * 0.05;
      }

      if (cost < bestCost) {
        bestCost = cost;
        bestIndex = index;
      }
    }

    route.push(remaining[bestIndex]);
    remaining.splice(bestIndex, 1);
  }

  return route;
}

const ROUTE_OPTIMIZER_MAX_ITERATIONS = 100;
const ROUTE_START_CANDIDATES_LIMIT = 8;

function buildCostTable(nodes, anchorStart, anchorEnd, costGetter) {
  const n = nodes.length;
  const startCosts = new Float64Array(n);
  const endCosts = new Float64Array(n);
  const pairCosts = new Float64Array(n * n);

  for (let i = 0; i < n; i += 1) {
    startCosts[i] = anchorStart ? getLegCost(anchorStart, nodes[i], costGetter) : 0;
    endCosts[i] = anchorEnd ? getLegCost(nodes[i], anchorEnd, costGetter) : 0;

    for (let j = 0; j < n; j += 1) {
      if (i !== j) {
        pairCosts[i * n + j] = getLegCost(nodes[i], nodes[j], costGetter);
      }
    }
  }

  let isSymmetric = true;
  for (let i = 0; i < n && isSymmetric; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (Math.abs(pairCosts[i * n + j] - pairCosts[j * n + i]) > 1e-9) {
        isSymmetric = false;
        break;
      }
    }
  }

  return { n, startCosts, endCosts, pairCosts, isSymmetric };
}

function tableEdgeCost(table, fromIndex, toIndex) {
  if (fromIndex === -1 && toIndex === -2) {
    return 0;
  }
  if (fromIndex === -1) {
    return table.startCosts[toIndex];
  }
  if (toIndex === -2) {
    return table.endCosts[fromIndex];
  }
  return table.pairCosts[fromIndex * table.n + toIndex];
}

function scoreOrderFromTable(order, table) {
  if (order.length === 0) {
    return 0;
  }

  let total = table.startCosts[order[0]] + table.endCosts[order[order.length - 1]];
  for (let index = 0; index < order.length - 1; index += 1) {
    total += table.pairCosts[order[index] * table.n + order[index + 1]];
  }
  return total;
}

function buildNearestNeighborSeedFromTable(n, startIndex, table) {
  const remaining = [];
  for (let index = 0; index < n; index += 1) {
    if (index !== startIndex) {
      remaining.push(index);
    }
  }

  const order = [startIndex];
  while (remaining.length > 0) {
    const current = order[order.length - 1];
    let bestPos = 0;
    let bestCost = Number.POSITIVE_INFINITY;

    for (let pos = 0; pos < remaining.length; pos += 1) {
      const candidate = remaining[pos];
      let cost = table.pairCosts[current * n + candidate];
      if (remaining.length > 1) {
        cost -= table.endCosts[candidate] * 0.05;
      }

      if (cost < bestCost) {
        bestCost = cost;
        bestPos = pos;
      }
    }

    order.push(remaining[bestPos]);
    remaining.splice(bestPos, 1);
  }

  return order;
}

function twoOptOrderIndices(initialOrder, table, { fixedStartCount = 0, fixedEndCount = 0, maxIterations = ROUTE_OPTIMIZER_MAX_ITERATIONS } = {}) {
  const n = initialOrder.length;
  const movableStart = Math.max(0, fixedStartCount);
  const movableEnd = n - 1 - Math.max(0, fixedEndCount);

  if (movableEnd - movableStart + 1 < 2) {
    return [...initialOrder];
  }

  const order = [...initialOrder];

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    let bestDelta = -1e-6;
    let bestI = -1;
    let bestJ = -1;

    for (let i = movableStart; i < movableEnd; i += 1) {
      const prevNode = i > 0 ? order[i - 1] : -1;

      for (let j = i + 1; j <= movableEnd; j += 1) {
        const nextNode = j + 1 < n ? order[j + 1] : -2;
        let delta;

        if (table.isSymmetric) {
          const oldCost =
            tableEdgeCost(table, prevNode, order[i]) +
            tableEdgeCost(table, order[j], nextNode);
          const newCost =
            tableEdgeCost(table, prevNode, order[j]) +
            tableEdgeCost(table, order[i], nextNode);
          delta = newCost - oldCost;
        } else {
          let oldCost =
            tableEdgeCost(table, prevNode, order[i]) +
            tableEdgeCost(table, order[j], nextNode);
          let newCost =
            tableEdgeCost(table, prevNode, order[j]) +
            tableEdgeCost(table, order[i], nextNode);

          for (let k = i; k < j; k += 1) {
            oldCost += table.pairCosts[order[k] * table.n + order[k + 1]];
            newCost += table.pairCosts[order[k + 1] * table.n + order[k]];
          }
          delta = newCost - oldCost;
        }

        if (delta < bestDelta) {
          bestDelta = delta;
          bestI = i;
          bestJ = j;
        }
      }
    }

    if (bestI === -1) {
      break;
    }

    let left = bestI;
    let right = bestJ;
    while (left < right) {
      const tmp = order[left];
      order[left] = order[right];
      order[right] = tmp;
      left += 1;
      right -= 1;
    }
  }

  return order;
}

function orOptOrderIndices(initialOrder, table, { fixedStartCount = 0, fixedEndCount = 0, maxIterations = ROUTE_OPTIMIZER_MAX_ITERATIONS } = {}) {
  const n = initialOrder.length;
  const movableStart = Math.max(0, fixedStartCount);
  const movableEnd = n - 1 - Math.max(0, fixedEndCount);

  if (movableEnd - movableStart + 1 < 3) {
    return [...initialOrder];
  }

  let order = [...initialOrder];

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    let improved = false;

    for (const segLen of [1, 2]) {
      const maxInsert = n - segLen - Math.max(0, fixedEndCount);

      for (let i = movableStart; i <= movableEnd - segLen + 1; i += 1) {
        const prevNode = i > 0 ? order[i - 1] : -1;
        const firstSeg = order[i];
        const lastSeg = order[i + segLen - 1];
        const nextNode = i + segLen < n ? order[i + segLen] : -2;

        const baseRemoved =
          tableEdgeCost(table, prevNode, firstSeg) +
          tableEdgeCost(table, lastSeg, nextNode);
        const baseAdded = tableEdgeCost(table, prevNode, nextNode);

        for (let insertAt = movableStart; insertAt <= maxInsert; insertAt += 1) {
          if (insertAt === i) {
            continue;
          }

          const insertPrev =
            insertAt === 0
              ? -1
              : insertAt - 1 < i
                ? order[insertAt - 1]
                : order[insertAt - 1 + segLen];
          const insertNext =
            insertAt === n - segLen
              ? -2
              : insertAt < i
                ? order[insertAt]
                : order[insertAt + segLen];

          const delta =
            baseAdded +
            tableEdgeCost(table, insertPrev, firstSeg) +
            tableEdgeCost(table, lastSeg, insertNext) -
            (baseRemoved + tableEdgeCost(table, insertPrev, insertNext));

          if (delta < -1e-6) {
            const segment = order.slice(i, i + segLen);
            const remainder = [...order.slice(0, i), ...order.slice(i + segLen)];
            order = [
              ...remainder.slice(0, insertAt),
              ...segment,
              ...remainder.slice(insertAt),
            ];
            improved = true;
            break;
          }
        }

        if (improved) {
          break;
        }
      }

      if (improved) {
        break;
      }
    }

    if (!improved) {
      break;
    }
  }

  return order;
}

export function twoOptRoute(
  route,
  anchorStart,
  anchorEnd,
  costGetter,
  { fixedStartCount = 0, fixedEndCount = 0, maxIterations = ROUTE_OPTIMIZER_MAX_ITERATIONS } = {},
) {
  if (!Array.isArray(route) || route.length < 2) {
    return Array.isArray(route) ? [...route] : [];
  }

  const table = buildCostTable(route, anchorStart, anchorEnd, costGetter);
  const initialIndices = route.map((_, index) => index);
  const bestIndices = twoOptOrderIndices(initialIndices, table, {
    fixedStartCount,
    fixedEndCount,
    maxIterations,
  });

  return bestIndices.map((index) => route[index]);
}

export function orOptRoute(
  route,
  anchorStart,
  anchorEnd,
  costGetter,
  { fixedStartCount = 0, fixedEndCount = 0, maxIterations = ROUTE_OPTIMIZER_MAX_ITERATIONS } = {},
) {
  if (!Array.isArray(route) || route.length < 3) {
    return Array.isArray(route) ? [...route] : [];
  }

  const table = buildCostTable(route, anchorStart, anchorEnd, costGetter);
  const initialIndices = route.map((_, index) => index);
  const bestIndices = orOptOrderIndices(initialIndices, table, {
    fixedStartCount,
    fixedEndCount,
    maxIterations,
  });

  return bestIndices.map((index) => route[index]);
}

function solveExactOpenTsp(nodes, anchorStart, anchorEnd, costGetter) {
  const n = nodes.length;
  if (n <= 1) {
    return [...nodes];
  }

  const startCosts = nodes.map((node) =>
    anchorStart ? getLegCost(anchorStart, node, costGetter) : 0,
  );
  const endCosts = nodes.map((node) =>
    anchorEnd ? getLegCost(node, anchorEnd, costGetter) : 0,
  );
  const pairCosts = Array.from({ length: n }, (_, fromIndex) =>
    Array.from({ length: n }, (_, toIndex) =>
      fromIndex === toIndex ? 0 : getLegCost(nodes[fromIndex], nodes[toIndex], costGetter),
    ),
  );

  const maskCount = 1 << n;
  const dp = Array.from({ length: maskCount }, () => new Float64Array(n).fill(Number.POSITIVE_INFINITY));
  const parent = Array.from({ length: maskCount }, () => new Int16Array(n).fill(-1));

  for (let i = 0; i < n; i += 1) {
    dp[1 << i][i] = startCosts[i];
  }

  for (let mask = 1; mask < maskCount; mask += 1) {
    for (let last = 0; last < n; last += 1) {
      if ((mask & (1 << last)) === 0) {
        continue;
      }

      const currentCost = dp[mask][last];
      if (!Number.isFinite(currentCost)) {
        continue;
      }

      for (let next = 0; next < n; next += 1) {
        if ((mask & (1 << next)) !== 0) {
          continue;
        }

        const nextMask = mask | (1 << next);
        const nextCost = currentCost + pairCosts[last][next];

        if (nextCost < dp[nextMask][next]) {
          dp[nextMask][next] = nextCost;
          parent[nextMask][next] = last;
        }
      }
    }
  }

  const fullMask = maskCount - 1;
  let bestLast = 0;
  let bestTotal = Number.POSITIVE_INFINITY;

  for (let last = 0; last < n; last += 1) {
    const total = dp[fullMask][last] + endCosts[last];
    if (total < bestTotal) {
      bestTotal = total;
      bestLast = last;
    }
  }

  const orderedIndices = [];
  let mask = fullMask;
  let cursor = bestLast;

  while (cursor !== -1) {
    orderedIndices.push(cursor);
    const prev = parent[mask][cursor];
    mask ^= 1 << cursor;
    cursor = prev;
  }

  orderedIndices.reverse();
  return orderedIndices.map((index) => nodes[index]);
}

function selectStartCandidateIndices(movable, effectiveStartAnchor, table) {
  if (effectiveStartAnchor) {
    return movable
      .map((_, index) => index)
      .sort((left, right) => table.startCosts[left] - table.startCosts[right])
      .slice(0, 4);
  }

  if (movable.length <= ROUTE_START_CANDIDATES_LIMIT) {
    return movable.map((_, index) => index);
  }

  const chosen = new Set([0, movable.length - 1]);
  let minLatIdx = 0;
  let maxLatIdx = 0;
  let minLngIdx = 0;
  let maxLngIdx = 0;

  for (let index = 1; index < movable.length; index += 1) {
    if (Number(movable[index].lat) < Number(movable[minLatIdx].lat)) minLatIdx = index;
    if (Number(movable[index].lat) > Number(movable[maxLatIdx].lat)) maxLatIdx = index;
    if (Number(movable[index].lng) < Number(movable[minLngIdx].lng)) minLngIdx = index;
    if (Number(movable[index].lng) > Number(movable[maxLngIdx].lng)) maxLngIdx = index;
  }

  for (const extremeIdx of [minLatIdx, maxLatIdx, minLngIdx, maxLngIdx]) {
    if (chosen.size < ROUTE_START_CANDIDATES_LIMIT) {
      chosen.add(extremeIdx);
    }
  }

  while (chosen.size < ROUTE_START_CANDIDATES_LIMIT) {
    let farthestIdx = -1;
    let farthestDist = -1;

    for (let index = 0; index < movable.length; index += 1) {
      if (chosen.has(index)) {
        continue;
      }
      let nearest = Number.POSITIVE_INFINITY;
      for (const picked of chosen) {
        const dist = haversineDistanceKm(movable[index], movable[picked]);
        if (dist < nearest) {
          nearest = dist;
        }
      }
      if (nearest > farthestDist) {
        farthestDist = nearest;
        farthestIdx = index;
      }
    }

    if (farthestIdx === -1) {
      break;
    }
    chosen.add(farthestIdx);
  }

  return [...chosen];
}

export function optimizeRouteOrder(
  nodes,
  {
    startAnchor = null,
    endAnchor = null,
    costGetter = (from, to) => getTravelLeg(from, to, "walk"),
    fixedStartId = null,
    fixedEndId = null,
  } = {},
) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return [];
  }

  if (nodes.length === 1) {
    return [...nodes];
  }

  const safeStartAnchor = hasValidCoordinates(startAnchor) ? startAnchor : null;
  const safeEndAnchor = hasValidCoordinates(endAnchor) ? endAnchor : null;

  const fixedStartNode =
    fixedStartId !== null && fixedStartId !== undefined
      ? nodes.find((node) => String(node.id) === String(fixedStartId)) ?? null
      : null;
  const fixedEndNode =
    fixedEndId !== null &&
    fixedEndId !== undefined &&
    String(fixedEndId) !== String(fixedStartNode?.id ?? "")
      ? nodes.find((node) => String(node.id) === String(fixedEndId)) ?? null
      : null;

  const middle = nodes.filter(
    (node) =>
      String(node.id) !== String(fixedStartNode?.id ?? "") &&
      String(node.id) !== String(fixedEndNode?.id ?? ""),
  );
  const movable = middle.filter((node) => hasValidCoordinates(node));
  const invalidMovable = middle.filter((node) => !hasValidCoordinates(node));

  if (movable.length <= 1) {
    return [
      ...(fixedStartNode ? [fixedStartNode] : []),
      ...movable,
      ...invalidMovable,
      ...(fixedEndNode ? [fixedEndNode] : []),
    ];
  }

  const effectiveStartAnchor =
    fixedStartNode && hasValidCoordinates(fixedStartNode) ? fixedStartNode : safeStartAnchor;
  const effectiveEndAnchor =
    fixedEndNode && hasValidCoordinates(fixedEndNode) ? fixedEndNode : safeEndAnchor;

  let bestMovable;

  if (movable.length <= 10) {
    bestMovable = solveExactOpenTsp(
      movable,
      effectiveStartAnchor,
      effectiveEndAnchor,
      costGetter,
    );
  } else {
    const table = buildCostTable(movable, effectiveStartAnchor, effectiveEndAnchor, costGetter);
    const initialIndices = movable.map((_, index) => index);
    let bestIndices = initialIndices;
    let bestScore = scoreOrderFromTable(initialIndices, table);

    const evaluateCandidate = (seedIndices) => {
      const afterTwoOpt = twoOptOrderIndices(seedIndices, table);
      const afterOrOpt = orOptOrderIndices(afterTwoOpt, table);
      const candidateScore = scoreOrderFromTable(afterOrOpt, table);
      if (candidateScore + 1e-9 < bestScore) {
        bestScore = candidateScore;
        bestIndices = afterOrOpt;
      }
    };

    evaluateCandidate(initialIndices);

    const startCandidateIndices = selectStartCandidateIndices(
      movable,
      effectiveStartAnchor,
      table,
    );

    for (const startIndex of startCandidateIndices) {
      const seed = buildNearestNeighborSeedFromTable(movable.length, startIndex, table);
      evaluateCandidate(seed);
    }

    bestMovable = bestIndices.map((index) => movable[index]);
  }

  return [
    ...(fixedStartNode ? [fixedStartNode] : []),
    ...bestMovable,
    ...invalidMovable,
    ...(fixedEndNode ? [fixedEndNode] : []),
  ];
}

function splitOversizedCluster(cluster) {
  if (cluster.length <= WALK_CLUSTER_MAX_STOPS) {
    return [cluster];
  }

  // Project onto the cluster's longest axis so split sub-clusters stay spatially contiguous.
  let pointA = cluster[0];
  let pointB = cluster[0];
  let maxDist = -1;

  for (let i = 0; i < cluster.length; i += 1) {
    for (let j = i + 1; j < cluster.length; j += 1) {
      const dist = haversineDistanceKm(cluster[i], cluster[j]);
      if (dist > maxDist) {
        maxDist = dist;
        pointA = cluster[i];
        pointB = cluster[j];
      }
    }
  }

  const axisLat = Number(pointB.lat) - Number(pointA.lat);
  const axisLng = Number(pointB.lng) - Number(pointA.lng);
  const sorted = [...cluster].sort((left, right) => {
    const projLeft =
      (Number(left.lat) - Number(pointA.lat)) * axisLat +
      (Number(left.lng) - Number(pointA.lng)) * axisLng;
    const projRight =
      (Number(right.lat) - Number(pointA.lat)) * axisLat +
      (Number(right.lng) - Number(pointA.lng)) * axisLng;
    return projLeft - projRight;
  });
  const clusters = [];

  for (let index = 0; index < sorted.length; index += WALK_CLUSTER_MAX_STOPS) {
    clusters.push(sorted.slice(index, index + WALK_CLUSTER_MAX_STOPS));
  }

  return clusters;
}

function buildWalkClusters(nodes) {
  const visited = new Set();
  const clusters = [];

  for (const node of nodes) {
    if (visited.has(node.id)) {
      continue;
    }

    const queue = [node];
    const cluster = [];

    while (queue.length > 0) {
      const current = queue.shift();

      if (!current || visited.has(current.id)) {
        continue;
      }

      visited.add(current.id);
      cluster.push(current);

      for (const candidate of nodes) {
        if (visited.has(candidate.id)) {
          continue;
        }

        const distanceKm = haversineDistanceKm(current, candidate);
        if (distanceKm <= WALK_CLUSTER_MAX_DISTANCE_KM) {
          queue.push(candidate);
        }
      }
    }

    clusters.push(...splitOversizedCluster(cluster));
  }

  return clusters.map((cluster, index) => ({
    id: `cluster-${index + 1}`,
    nodes: cluster,
    center: getCentroid(cluster),
  }));
}

function buildClusterMap(clusters) {
  const clusterByStopId = new Map();

  for (const cluster of clusters) {
    for (const node of cluster.nodes) {
      clusterByStopId.set(node.id, cluster.id);
    }
  }

  return clusterByStopId;
}

function optimizePublicDay(
  nodes,
  transportType,
  startAnchor,
  endAnchor,
  { fixedStartId = null, fixedEndId = null } = {},
) {
  const costGetter = (from, to) => getTravelLeg(from, to, transportType);
  const orderedNodes = optimizeRouteOrder(nodes, {
    startAnchor,
    endAnchor,
    costGetter,
    fixedStartId,
    fixedEndId,
  });
  const legs = orderedNodes.map((node, index) =>
    index === orderedNodes.length - 1
      ? { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: transportType }
      : costGetter(node, orderedNodes[index + 1]),
  );

  const startLeg =
    startAnchor && orderedNodes.length > 0
      ? costGetter(startAnchor, orderedNodes[0])
      : { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: transportType };
  const endLeg =
    endAnchor && orderedNodes.length > 0
      ? costGetter(orderedNodes[orderedNodes.length - 1], endAnchor)
      : { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: transportType };

  return {
    orderedNodes,
    legs,
    startLeg,
    endLeg,
    clusterCount: 0,
    clusterByStopId: null,
    fixedStartId,
    fixedEndId,
  };
}

function optimizeCarDay(
  nodes,
  startAnchor,
  endAnchor,
  { fixedStartId = null, fixedEndId = null } = {},
) {
  const fixedStartNode =
    fixedStartId !== null && fixedStartId !== undefined
      ? nodes.find((node) => String(node.id) === String(fixedStartId)) ?? null
      : null;
  const fixedEndNode =
    fixedEndId !== null &&
    fixedEndId !== undefined &&
    String(fixedEndId) !== String(fixedStartNode?.id ?? "")
      ? nodes.find((node) => String(node.id) === String(fixedEndId)) ?? null
      : null;

  const middleNodes = nodes.filter(
    (node) =>
      String(node.id) !== String(fixedStartNode?.id ?? "") &&
      String(node.id) !== String(fixedEndNode?.id ?? ""),
  );

  const clusters = buildWalkClusters(middleNodes);
  const clusterByStopId = buildClusterMap(clusters);
  const effectiveStartAnchor = fixedStartNode ?? startAnchor;
  const effectiveEndAnchor = fixedEndNode ?? endAnchor;

  const clusterRoute = optimizeRouteOrder(
    clusters.map((cluster) => ({
      id: cluster.id,
      ...cluster.center,
      cluster,
    })),
    {
      startAnchor: effectiveStartAnchor,
      endAnchor: effectiveEndAnchor,
      costGetter: (from, to) => getTravelLeg(from, to, "car"),
    },
  );

  const orderedNodes = [];
  if (fixedStartNode) {
    orderedNodes.push(fixedStartNode);
  }

  for (let clusterIndex = 0; clusterIndex < clusterRoute.length; clusterIndex += 1) {
    const clusterPoint = clusterRoute[clusterIndex];
    const cluster = clusterPoint.cluster;
    const prevPoint =
      orderedNodes.length > 0 ? orderedNodes[orderedNodes.length - 1] : effectiveStartAnchor;
    const nextPoint =
      clusterIndex + 1 < clusterRoute.length
        ? clusterRoute[clusterIndex + 1].center
        : effectiveEndAnchor;

    const internalRoute = optimizeRouteOrder(cluster.nodes, {
      startAnchor: prevPoint,
      endAnchor: nextPoint,
      costGetter: (from, to) =>
        getTravelLeg(from, to, "car", {
          internalWalk: from !== prevPoint && to !== nextPoint,
        }),
    });

    for (const node of internalRoute) {
      orderedNodes.push(node);
    }
  }

  if (fixedEndNode) {
    orderedNodes.push(fixedEndNode);
  }

  const legs = orderedNodes.map((node, index) => {
    const nextNode = orderedNodes[index + 1];

    if (!nextNode) {
      return { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: "car" };
    }

    const sameCluster =
      clusterByStopId.has(node.id) &&
      clusterByStopId.get(node.id) === clusterByStopId.get(nextNode.id);
    return getTravelLeg(node, nextNode, "car", { internalWalk: sameCluster });
  });

  const startLeg =
    startAnchor && orderedNodes.length > 0
      ? getTravelLeg(startAnchor, orderedNodes[0], "car")
      : { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: "car" };
  const endLeg =
    endAnchor && orderedNodes.length > 0
      ? getTravelLeg(orderedNodes[orderedNodes.length - 1], endAnchor, "car")
      : { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: "car" };

  return {
    orderedNodes,
    legs,
    startLeg,
    endLeg,
    clusterCount: clusters.filter((cluster) => cluster.nodes.length > 1).length,
    clusterByStopId,
    fixedStartId: fixedStartNode ? fixedStartNode.id : null,
    fixedEndId: fixedEndNode ? fixedEndNode.id : null,
  };
}

export function optimizeDayRoute(
  nodes,
  {
    transportType = "walk",
    startAnchor = null,
    endAnchor = null,
    fixedStartId = null,
    fixedEndId = null,
    pinLodgingEnd = true,
  } = {},
) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return {
      orderedNodes: [],
      legs: [],
      startLeg: { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: transportType },
      endLeg: { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: transportType },
      clusterCount: 0,
      clusterByStopId: null,
      fixedStartId: null,
      fixedEndId: null,
    };
  }

  const safeStartAnchor = hasValidCoordinates(startAnchor) ? startAnchor : null;
  const safeEndAnchor = hasValidCoordinates(endAnchor) ? endAnchor : null;
  const validNodes = nodes.filter((node) => hasValidCoordinates(node));
  const invalidNodes = nodes.filter((node) => !hasValidCoordinates(node));

  if (validNodes.length === 0) {
    return {
      orderedNodes: [...invalidNodes],
      legs: invalidNodes.map(() => ({ distanceKm: 0, minutes: 0, rawMinutes: 0, kind: transportType })),
      startLeg: { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: transportType },
      endLeg: { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: transportType },
      clusterCount: 0,
      clusterByStopId: null,
      fixedStartId: null,
      fixedEndId: null,
    };
  }

  let resolvedFixedStartId =
    fixedStartId !== null &&
    fixedStartId !== undefined &&
    validNodes.some((node) => String(node.id) === String(fixedStartId))
      ? fixedStartId
      : null;
  let resolvedFixedEndId =
    fixedEndId !== null &&
    fixedEndId !== undefined &&
    validNodes.some((node) => String(node.id) === String(fixedEndId))
      ? fixedEndId
      : null;

  const lodgingStops = validNodes.filter((node) => node.category_key === "lodging");

  if (
    !resolvedFixedStartId &&
    validNodes.length > 1 &&
    validNodes[0]?.category_key === "lodging"
  ) {
    resolvedFixedStartId = validNodes[0].id;
  }

  if (pinLodgingEnd && !resolvedFixedEndId && !safeEndAnchor && validNodes.length > 1) {
    const endCandidate = [...lodgingStops]
      .reverse()
      .find((node) => String(node.id) !== String(resolvedFixedStartId ?? ""));
    if (endCandidate) {
      resolvedFixedEndId = endCandidate.id;
    }
  }

  const baseResult =
    transportType === "car"
      ? optimizeCarDay(validNodes, safeStartAnchor, safeEndAnchor, {
          fixedStartId: resolvedFixedStartId,
          fixedEndId: resolvedFixedEndId,
        })
      : optimizePublicDay(validNodes, transportType, safeStartAnchor, safeEndAnchor, {
          fixedStartId: resolvedFixedStartId,
          fixedEndId: resolvedFixedEndId,
        });

  if (invalidNodes.length === 0) {
    return baseResult;
  }

  return {
    ...baseResult,
    orderedNodes: [...baseResult.orderedNodes, ...invalidNodes],
    legs: [
      ...baseResult.legs,
      ...invalidNodes.map(() => ({
        distanceKm: 0,
        minutes: 0,
        rawMinutes: 0,
        kind: transportType,
      })),
    ],
  };
}

function orderStopsByRequestedIds(nodes, requestedIds = []) {
  if (!Array.isArray(requestedIds) || requestedIds.length === 0) {
    return [...nodes];
  }

  const nodeById = new Map(nodes.map((node) => [String(node.id), node]));
  const ordered = requestedIds
    .map((id) => nodeById.get(String(id)))
    .filter(Boolean);
  const usedIds = new Set(ordered.map((node) => String(node.id)));
  const remaining = nodes.filter((node) => !usedIds.has(String(node.id)));

  return [...ordered, ...remaining];
}

function optimizeManualDay(nodes, transportType, startAnchor, endAnchor, requestedIds = []) {
  const orderedNodes = orderStopsByRequestedIds(nodes, requestedIds);
  const clusters = transportType === "car" ? buildWalkClusters(nodes) : [];
  const clusterByStopId = transportType === "car" ? buildClusterMap(clusters) : null;
  const legs = orderedNodes.map((node, index) => {
    const nextNode = orderedNodes[index + 1];

    if (!nextNode) {
      return { distanceKm: 0, minutes: 0, kind: transportType };
    }

    const sameCluster =
      transportType === "car" &&
      clusterByStopId &&
      clusterByStopId.get(node.id) === clusterByStopId.get(nextNode.id);

    return getTravelLeg(node, nextNode, transportType, { internalWalk: sameCluster });
  });

  const startLeg =
    startAnchor && orderedNodes.length > 0
      ? getTravelLeg(startAnchor, orderedNodes[0], transportType)
      : { distanceKm: 0, minutes: 0, kind: transportType };
  const endLeg =
    endAnchor && orderedNodes.length > 0
      ? getTravelLeg(orderedNodes[orderedNodes.length - 1], endAnchor, transportType)
      : { distanceKm: 0, minutes: 0, kind: transportType };

  return {
    orderedNodes,
    legs,
    startLeg,
    endLeg,
    clusterCount: clusters.filter((cluster) => cluster.nodes.length > 1).length,
    clusterByStopId,
  };
}

function estimateCongestion(stop, arrivalMinutes, tripTheme) {
  const hour = Math.floor(arrivalMinutes / 60);
  const lunchHour = Math.floor(parseTimeToMinutes(tripTheme.lunchTime ?? "12:00") / 60);
  const dinnerHour = Math.floor(parseTimeToMinutes(tripTheme.dinnerTime ?? "18:30") / 60);

  const baseByCategory = {
    transport: 60,
    cafe: 52,
    activity: 38,
    view: 44,
  };

  let score = baseByCategory[stop.category_key] ?? 45;

  if (hour >= 12 && hour <= 14) {
    score += 10;
  }

  if (hour >= 18 && hour <= 20) {
    score += 8;
  }

  if (stop.category_key === "cafe" && (hour === lunchHour || hour === dinnerHour)) {
    score += 15;
  }

  if (tripTheme.tags?.includes("맛집") && stop.category_key === "cafe") {
    score += 5;
  }

  return clamp(Math.round(score), 20, 95);
}

function isMealStop(stop) {
  return stop.category_key === "restaurant";
}

function isRestStop(stop) {
  return stop.category_key === "cafe";
}

function getDayTimeWindow(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return {
      startMinutes: DEFAULT_DAY_START_MINUTE,
      endMinutes: DEFAULT_DAY_END_MINUTE,
    };
  }

  const startMinutes = Math.min(
    ...nodes.map((node) => parseTimeToMinutes(node.arrival_time)),
  );
  const endMinutes = Math.max(
    ...nodes.map((node) => {
      if (node.leave_time) {
        const leaveMinutes = parseTimeToMinutes(node.leave_time);
        return leaveMinutes;
      }

      return parseTimeToMinutes(node.arrival_time) + Number(node.stay_minutes ?? 0);
    }),
  );

  return {
    startMinutes,
    endMinutes: Math.max(endMinutes, startMinutes + 180),
  };
}

function clampToDayWindow(minutes, { startMinutes, endMinutes }, paddingMinutes = 45) {
  const lowerBound = startMinutes + paddingMinutes;
  const upperBound = endMinutes - paddingMinutes;

  if (upperBound <= lowerBound) {
    return Math.round((startMinutes + endMinutes) / 2);
  }

  return clamp(minutes, lowerBound, upperBound);
}

function getMealAndRestTargets(nodes, tripTheme) {
  const dayWindow = getDayTimeWindow(nodes);
  const lunchMinutes = clampToDayWindow(
    parseTimeToMinutes(tripTheme.lunchTime ?? "12:00"),
    dayWindow,
  );
  const dinnerMinutes = clampToDayWindow(
    parseTimeToMinutes(tripTheme.dinnerTime ?? "18:30"),
    dayWindow,
  );
  const hasDinnerSlot = dinnerMinutes - lunchMinutes >= 120;
  const cafeBaseMinutes = hasDinnerSlot
    ? Math.round((lunchMinutes + dinnerMinutes) / 2)
    : lunchMinutes + 120;
  const cafeMinutes = clampToDayWindow(cafeBaseMinutes, dayWindow, 30);

  return {
    lunchMinutes,
    dinnerMinutes,
    cafeMinutes,
    hasDinnerSlot,
  };
}

function getOrderedLeg(from, to, transportType, clusterByStopId) {
  if (!from || !to) {
    return { distanceKm: 0, minutes: 0, kind: transportType };
  }

  const sameCluster =
    transportType === "car" &&
    clusterByStopId &&
    clusterByStopId.get(from.id) === clusterByStopId.get(to.id);

  return getTravelLeg(from, to, transportType, { internalWalk: sameCluster });
}

function computeTotalTravelMinutes(nodes, { transportType, startAnchor, endAnchor = null, clusterByStopId }) {
  let total = 0;

  if (startAnchor && nodes[0]) {
    total += getOrderedLeg(startAnchor, nodes[0], transportType, clusterByStopId).minutes;
  }

  for (let index = 0; index < nodes.length - 1; index += 1) {
    total += getOrderedLeg(nodes[index], nodes[index + 1], transportType, clusterByStopId).minutes;
  }

  if (endAnchor && nodes.length > 0) {
    total += getOrderedLeg(nodes[nodes.length - 1], endAnchor, transportType, clusterByStopId).minutes;
  }

  return total;
}

function computeDayRouteDistanceKm(nodes, { startAnchor = null, endAnchor = null } = {}) {
  const validNodes = nodes.filter((node) => hasValidCoordinates(node));
  if (validNodes.length === 0) {
    return 0;
  }

  const safeStart = hasValidCoordinates(startAnchor) ? startAnchor : null;
  const safeEnd = hasValidCoordinates(endAnchor) ? endAnchor : null;
  let total = 0;

  if (safeStart) {
    total += haversineDistanceKm(safeStart, validNodes[0]);
  }

  for (let index = 0; index < validNodes.length - 1; index += 1) {
    total += haversineDistanceKm(validNodes[index], validNodes[index + 1]);
  }

  if (safeEnd) {
    total += haversineDistanceKm(validNodes[validNodes.length - 1], safeEnd);
  }

  return total;
}

function scoreTimedOrder(nodes, {
  targetStopId,
  targetMinutes,
  transportType,
  startAnchor,
  endAnchor = null,
  clusterByStopId,
}) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return Number.POSITIVE_INFINITY;
  }

  const originalStartMinutes = Math.min(
    ...nodes.map((node) => parseTimeToMinutes(node.arrival_time)),
  );
  let currentMinutes = originalStartMinutes;
  let totalTravelMinutes = 0;

  if (startAnchor && nodes[0]) {
    const startLeg = getOrderedLeg(startAnchor, nodes[0], transportType, clusterByStopId);
    currentMinutes += startLeg.minutes;
    totalTravelMinutes += startLeg.minutes;
  }

  let targetArrivalMinutes = null;

  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];

    if (String(node.id) === String(targetStopId)) {
      targetArrivalMinutes = currentMinutes;
    }

    currentMinutes += Number(node.stay_minutes ?? 0);

    const nextNode = nodes[index + 1];
    if (nextNode) {
      const leg = getOrderedLeg(node, nextNode, transportType, clusterByStopId);
      currentMinutes += leg.minutes;
      totalTravelMinutes += leg.minutes;
    }
  }

  if (endAnchor && nodes.length > 0) {
    totalTravelMinutes += getOrderedLeg(
      nodes[nodes.length - 1],
      endAnchor,
      transportType,
      clusterByStopId,
    ).minutes;
  }

  if (targetArrivalMinutes === null) {
    return Number.POSITIVE_INFINITY;
  }

  return Math.abs(targetArrivalMinutes - targetMinutes) + totalTravelMinutes * 0.85;
}

function moveBestStopToTimeSlot(nodes, {
  predicate,
  targetMinutes,
  transportType,
  startAnchor,
  endAnchor = null,
  clusterByStopId,
  lockedIds,
  fixedStartId = null,
  fixedEndId = null,
}) {
  const candidates = nodes.filter(
    (node) => predicate(node) && !lockedIds.has(String(node.id)),
  );

  if (candidates.length === 0) {
    return nodes;
  }

  const baselineTravelMinutes = computeTotalTravelMinutes(nodes, {
    transportType,
    startAnchor,
    endAnchor,
    clusterByStopId,
  });
  const baselineDistanceKm = computeDayRouteDistanceKm(nodes, {
    startAnchor,
    endAnchor,
  });

  let bestOrder = nodes;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestStopId = null;

  const hasFixedStart =
    fixedStartId !== null &&
    fixedStartId !== undefined &&
    nodes.length > 0 &&
    String(nodes[0].id) === String(fixedStartId);
  const hasFixedEnd =
    fixedEndId !== null &&
    fixedEndId !== undefined &&
    nodes.length > 1 &&
    String(nodes[nodes.length - 1].id) === String(fixedEndId);

  for (const candidate of candidates) {
    const baseOrder = nodes.filter((node) => String(node.id) !== String(candidate.id));
    const minIndex = hasFixedStart ? 1 : 0;
    const maxIndex = hasFixedEnd ? Math.max(minIndex, baseOrder.length - 1) : baseOrder.length;

    for (let index = minIndex; index <= maxIndex; index += 1) {
      const nextOrder = [
        ...baseOrder.slice(0, index),
        candidate,
        ...baseOrder.slice(index),
      ];
      const nextDistanceKm = computeDayRouteDistanceKm(nextOrder, {
        startAnchor,
        endAnchor,
      });

      if (nextDistanceKm > baselineDistanceKm + 1e-6) {
        continue;
      }

      const nextTravelMinutes = computeTotalTravelMinutes(nextOrder, {
        transportType,
        startAnchor,
        endAnchor,
        clusterByStopId,
      });

      if (nextTravelMinutes - baselineTravelMinutes > 20) {
        continue;
      }

      const score = scoreTimedOrder(nextOrder, {
        targetStopId: candidate.id,
        targetMinutes,
        transportType,
        startAnchor,
        endAnchor,
        clusterByStopId,
      });

      if (score < bestScore) {
        bestOrder = nextOrder;
        bestScore = score;
        bestStopId = candidate.id;
      }
    }
  }

  if (bestStopId !== null) {
    lockedIds.add(String(bestStopId));
  }

  return bestOrder;
}

function applyMealAndRestSlots(routeResult, {
  transportType,
  startAnchor,
  endAnchor = null,
  tripTheme,
}) {
  const beforeDistanceKm = computeDayRouteDistanceKm(routeResult.orderedNodes, {
    startAnchor,
    endAnchor,
  });
  let orderedNodes = [...routeResult.orderedNodes];
  const lockedIds = new Set();

  if (routeResult.fixedStartId !== null && routeResult.fixedStartId !== undefined) {
    lockedIds.add(String(routeResult.fixedStartId));
  }
  if (routeResult.fixedEndId !== null && routeResult.fixedEndId !== undefined) {
    lockedIds.add(String(routeResult.fixedEndId));
  }

  const {
    lunchMinutes,
    dinnerMinutes,
    cafeMinutes,
    hasDinnerSlot,
  } = getMealAndRestTargets(orderedNodes, tripTheme);

  orderedNodes = moveBestStopToTimeSlot(orderedNodes, {
    predicate: isMealStop,
    targetMinutes: lunchMinutes,
    transportType,
    startAnchor,
    endAnchor,
    clusterByStopId: routeResult.clusterByStopId,
    lockedIds,
    fixedStartId: routeResult.fixedStartId,
    fixedEndId: routeResult.fixedEndId,
  });

  if (hasDinnerSlot) {
    orderedNodes = moveBestStopToTimeSlot(orderedNodes, {
      predicate: isMealStop,
      targetMinutes: dinnerMinutes,
      transportType,
      startAnchor,
      endAnchor,
      clusterByStopId: routeResult.clusterByStopId,
      lockedIds,
      fixedStartId: routeResult.fixedStartId,
      fixedEndId: routeResult.fixedEndId,
    });
  }

  orderedNodes = moveBestStopToTimeSlot(orderedNodes, {
    predicate: isRestStop,
    targetMinutes: cafeMinutes,
    transportType,
    startAnchor,
    endAnchor,
    clusterByStopId: routeResult.clusterByStopId,
    lockedIds,
    fixedStartId: routeResult.fixedStartId,
    fixedEndId: routeResult.fixedEndId,
  });

  const afterDistanceKm = computeDayRouteDistanceKm(orderedNodes, {
    startAnchor,
    endAnchor,
  });
  if (afterDistanceKm > beforeDistanceKm + 1e-6) {
    return routeResult;
  }

  return {
    ...routeResult,
    orderedNodes,
  };
}

export function getDayTargets(totalStops, dayCount) {
  if (dayCount <= 0) {
    return [];
  }

  if (totalStops <= 0) {
    return Array.from({ length: dayCount }, () => 0);
  }

  if (dayCount === 1) {
    return [totalStops];
  }

  if (totalStops <= dayCount) {
    return Array.from({ length: dayCount }, (_, index) => (index < totalStops ? 1 : 0));
  }

  const weights = Array.from({ length: dayCount }, (_, index) => {
    if (dayCount === 2) {
      return 1;
    }

    if (index === 0 || index === dayCount - 1) {
      return 0.85;
    }

    return 1.15;
  });
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const targets = weights.map((weight) =>
    Math.max(1, Math.floor((totalStops * weight) / weightSum)),
  );

  while (targets.reduce((sum, target) => sum + target, 0) < totalStops) {
    let bestIndex = 0;
    let bestRatio = Number.POSITIVE_INFINITY;

    for (let index = 0; index < targets.length; index += 1) {
      const ratio = targets[index] / weights[index];
      if (ratio < bestRatio) {
        bestIndex = index;
        bestRatio = ratio;
      }
    }

    targets[bestIndex] += 1;
  }

  while (targets.reduce((sum, target) => sum + target, 0) > totalStops) {
    let bestIndex = targets.findIndex((target) => target > 1);

    if (bestIndex < 0) {
      break;
    }

    for (let index = 0; index < targets.length; index += 1) {
      if (targets[index] > targets[bestIndex] && targets[index] > 1) {
        bestIndex = index;
      }
    }

    targets[bestIndex] -= 1;
  }

  return targets;
}

function getClusterCenter(stops) {
  if (!Array.isArray(stops) || stops.length === 0) {
    return null;
  }

  return {
    lat: stops.reduce((sum, stop) => sum + Number(stop.lat), 0) / stops.length,
    lng: stops.reduce((sum, stop) => sum + Number(stop.lng), 0) / stops.length,
  };
}

function chooseFarthestStop(stops, seeds) {
  return stops.reduce((best, stop) => {
    const nearestSeedDistance =
      seeds.length === 0
        ? 0
        : Math.min(...seeds.map((seed) => haversineDistanceKm(stop, seed)));

    if (!best || nearestSeedDistance > best.distance) {
      return { stop, distance: nearestSeedDistance };
    }

    return best;
  }, null)?.stop ?? stops[0];
}

function computeTripDiameterKm(stops) {
  let maxDistance = 0;

  for (let i = 0; i < stops.length; i += 1) {
    for (let j = i + 1; j < stops.length; j += 1) {
      const dist = haversineDistanceKm(stops[i], stops[j]);
      if (dist > maxDistance) {
        maxDistance = dist;
      }
    }
  }

  return maxDistance;
}

export function buildDayBuckets(stops, dayRows, startPoint = null, endPoint = null) {
  if (!Array.isArray(dayRows) || dayRows.length === 0) {
    return [];
  }

  if (!Array.isArray(stops) || stops.length === 0) {
    return dayRows.map((dayRow) => ({
      dayRow,
      target: 0,
      stops: [],
    }));
  }

  const validStops = stops.filter((stop) => hasValidCoordinates(stop));
  const invalidStops = stops.filter((stop) => !hasValidCoordinates(stop));

  if (validStops.length === 0) {
    return dayRows.map((dayRow, index) => ({
      dayRow,
      target: 0,
      stops: invalidStops.filter(
        (stop) => Number(stop.day_number) === Number(dayRow.day_number) || (index === 0 && !stop.day_number),
      ),
    }));
  }

  if (dayRows.length === 1) {
    return [
      {
        dayRow: dayRows[0],
        target: stops.length,
        stops: [...validStops, ...invalidStops],
      },
    ];
  }

  const targets = getDayTargets(validStops.length, dayRows.length);
  const activeClusterCount = Math.min(dayRows.length, validStops.length);
  const coreStops = validStops.filter((stop) => !isMealStop(stop) && !isRestStop(stop));
  const mealStops = validStops.filter(isMealStop);
  const restStops = validStops.filter(isRestStop);
  const seedSource = coreStops.length > 0 ? coreStops : validStops;
  const seeds = [];

  const validStart = hasValidCoordinates(startPoint) ? startPoint : null;
  const validEnd = hasValidCoordinates(endPoint) ? endPoint : null;

  if (seedSource.length > 0) {
    const firstSeed = validStart
      ? seedSource.reduce((best, stop) =>
          !best || haversineDistanceKm(validStart, stop) < haversineDistanceKm(validStart, best)
            ? stop
            : best,
        null)
      : seedSource[0];

    if (firstSeed) {
      seeds.push(firstSeed);
    }

    while (seeds.length < activeClusterCount && seeds.length < seedSource.length) {
      const nextSeed = chooseFarthestStop(
        seedSource.filter((stop) => !seeds.some((seed) => seed.id === stop.id)),
        seeds,
      );

      if (!nextSeed) {
        break;
      }

      seeds.push(nextSeed);
    }

    while (seeds.length < activeClusterCount) {
      const nextSeed = chooseFarthestStop(
        validStops.filter((stop) => !seeds.some((seed) => seed.id === stop.id)),
        seeds,
      );

      if (!nextSeed) {
        break;
      }

      seeds.push(nextSeed);
    }
  }

  const diameterKm = Math.max(1, computeTripDiameterKm(validStops));
  const capacityPenaltyWeight = Math.max(2, diameterKm * 0.45);
  const mealPenaltyWeight = Math.max(1.5, diameterKm * 0.25);
  const restPenaltyWeight = Math.max(1.0, diameterKm * 0.18);

  const assignIntoClusters = (centers) => {
    const clusters = Array.from({ length: activeClusterCount }, (_, index) => ({
      target: targets[index] ?? Math.ceil(validStops.length / Math.max(1, activeClusterCount)),
      center: centers[index],
      stops: [],
    }));

    const seededIds = new Set();
    seeds.forEach((seed, index) => {
      if (clusters[index] && !seededIds.has(seed.id)) {
        clusters[index].stops.push(seed);
        seededIds.add(seed.id);
      }
    });

    const assignStop = (stop, options = {}) => {
      const { preferMealBalance = false, preferRestBalance = false } = options;
      const candidates = clusters
        .map((cluster, index) => {
          const currentCenter = getClusterCenter(cluster.stops) ?? cluster.center;
          const currentMealCount = cluster.stops.filter(isMealStop).length;
          const currentRestCount = cluster.stops.filter(isRestStop).length;
          const overCapacity = Math.max(0, cluster.stops.length - cluster.target + 1);
          const capacityPenalty =
            cluster.stops.length >= cluster.target ? capacityPenaltyWeight * overCapacity : 0;
          const mealPenalty = preferMealBalance && currentMealCount >= 2 ? mealPenaltyWeight : 0;
          const restPenalty = preferRestBalance && currentRestCount >= 1 ? restPenaltyWeight : 0;
          const distance = currentCenter ? haversineDistanceKm(stop, currentCenter) : index;

          return {
            cluster,
            score: distance + capacityPenalty + mealPenalty + restPenalty,
          };
        })
        .sort((left, right) => left.score - right.score);

      candidates[0]?.cluster.stops.push(stop);
    };

    coreStops
      .filter((stop) => !seededIds.has(stop.id))
      .forEach((stop) => assignStop(stop));
    mealStops
      .filter((stop) => !seededIds.has(stop.id))
      .forEach((stop) => assignStop(stop, { preferMealBalance: true }));
    restStops
      .filter((stop) => !seededIds.has(stop.id))
      .forEach((stop) => assignStop(stop, { preferRestBalance: true }));

    return clusters;
  };

  let centers = seeds.map((seed) => ({ lat: Number(seed.lat), lng: Number(seed.lng) }));
  let clusters = assignIntoClusters(centers);

  // K-means style refinement stabilizes cluster boundaries before ordering days.
  for (let iteration = 0; iteration < 5; iteration += 1) {
    const nextCenters = clusters.map(
      (cluster, index) => getClusterCenter(cluster.stops) ?? centers[index],
    );
    const shifted = nextCenters.some(
      (center, index) =>
        center &&
        centers[index] &&
        haversineDistanceKm(center, centers[index]) > 0.05,
    );

    if (!shifted) {
      break;
    }

    centers = nextCenters;
    clusters = assignIntoClusters(centers);
  }

  // Order clusters along an open path from startPoint to endPoint so consecutive days do not backtrack.
  const clusterNodes = clusters
    .filter((cluster) => cluster.stops.length > 0)
    .map((cluster, index) => {
      const center = getClusterCenter(cluster.stops) ?? cluster.center ?? validStops[0];
      return {
        id: `day-cluster-${index}`,
        lat: Number(center.lat),
        lng: Number(center.lng),
        cluster,
      };
    });

  const orderedClusterNodes = optimizeRouteOrder(clusterNodes, {
    startAnchor: validStart,
    endAnchor: validEnd,
    costGetter: (from, to) => {
      const distanceKm = haversineDistanceKm(from, to);
      return { distanceKm, minutes: distanceKm, rawMinutes: distanceKm, kind: "cluster" };
    },
  });

  const invalidByDay = new Map();
  for (const invalidStop of invalidStops) {
    const matchingDay =
      dayRows.find((d) => Number(d.day_number) === Number(invalidStop.day_number)) ??
      dayRows[dayRows.length - 1];
    const list = invalidByDay.get(matchingDay.day_number) ?? [];
    list.push(invalidStop);
    invalidByDay.set(matchingDay.day_number, list);
  }

  return dayRows.map((dayRow, index) => {
    const cluster = orderedClusterNodes[index]?.cluster ?? null;
    const extraInvalid = invalidByDay.get(dayRow.day_number) ?? [];
    return {
      dayRow,
      target: targets[index] ?? 0,
      stops: [...(cluster ? cluster.stops : []), ...extraInvalid],
    };
  });
}

function buildStopsByDayNumber(dayRows, stopRows) {
  const byDay = new Map(dayRows.map((dayRow) => [dayRow.day_number, []]));
  for (const stop of stopRows) {
    const targetDayNumber = byDay.has(stop.day_number)
      ? stop.day_number
      : dayRows[0]?.day_number;
    if (targetDayNumber !== undefined) {
      byDay.get(targetDayNumber).push(stop);
    }
  }
  return byDay;
}

function extractOriginalDayLodgingLayout(dayRows, originalStopsMap) {
  const layoutByDayNumber = new Map();

  for (const dayRow of dayRows) {
    const rawStops = originalStopsMap.get(dayRow.day_number) ?? [];
    const validStops = rawStops.filter(hasValidCoordinates);
    const lodgings = validStops.filter(isLodgingStop);
    const startLodging =
      validStops.length > 1 && isLodgingStop(validStops[0]) ? validStops[0] : null;
    const endLodging =
      validStops.length > 1
        ? [...lodgings]
            .reverse()
            .find((stop) => !startLodging || String(stop.id) !== String(startLodging.id)) ?? null
        : null;
    const middleLodgings = lodgings.filter(
      (stop) => stop !== startLodging && stop !== endLodging,
    );

    layoutByDayNumber.set(dayRow.day_number, {
      startLodging,
      middleLodgings,
      endLodging,
      fixedStartId: startLodging ? startLodging.id : null,
      fixedEndId: endLodging ? endLodging.id : null,
    });
  }

  return layoutByDayNumber;
}

function planRedistributedStopsByDay(dayRows, stopRows, startPoint, endPoint = null) {
  const originalStopsMap = buildStopsByDayNumber(dayRows, stopRows);
  const fixedPinsByDay = extractOriginalDayLodgingLayout(dayRows, originalStopsMap);

  if (dayRows.length <= 1 || stopRows.length <= 1) {
    return { stopsByDay: originalStopsMap, fixedPinsByDay };
  }

  const fixedValidByDayNumber = new Map(dayRows.map((dayRow) => [dayRow.day_number, []]));
  const invalidByDayNumber = new Map(dayRows.map((dayRow) => [dayRow.day_number, []]));
  const movableValidStops = [];

  for (const stop of stopRows) {
    if (!hasValidCoordinates(stop)) {
      const list = invalidByDayNumber.get(stop.day_number) ?? invalidByDayNumber.get(dayRows[0].day_number);
      list.push(stop);
      continue;
    }

    if (isFixedDayStop(stop)) {
      const list = fixedValidByDayNumber.get(stop.day_number) ?? fixedValidByDayNumber.get(dayRows[0].day_number);
      list.push(stop);
      continue;
    }

    movableValidStops.push(stop);
  }

  if (movableValidStops.length === 0) {
    return { stopsByDay: originalStopsMap, fixedPinsByDay };
  }

  const buckets = buildDayBuckets(movableValidStops, dayRows, startPoint, endPoint);
  const result = new Map();

  for (const bucket of buckets) {
    const dayNum = bucket.dayRow.day_number;
    const layout = fixedPinsByDay.get(dayNum);
    const fixedStops = fixedValidByDayNumber.get(dayNum) ?? [];
    const invalidStops = invalidByDayNumber.get(dayNum) ?? [];

    if (layout) {
      const assignedIds = new Set(
        [layout.startLodging, ...layout.middleLodgings, layout.endLodging]
          .filter(Boolean)
          .map((stop) => String(stop.id)),
      );
      const extraFixedStops = fixedStops.filter((stop) => !assignedIds.has(String(stop.id)));
      result.set(dayNum, [
        ...(layout.startLodging ? [layout.startLodging] : []),
        ...bucket.stops,
        ...layout.middleLodgings,
        ...extraFixedStops,
        ...(layout.endLodging ? [layout.endLodging] : []),
        ...invalidStops,
      ]);
    } else {
      result.set(dayNum, [...bucket.stops, ...fixedStops, ...invalidStops]);
    }
  }

  return { stopsByDay: result, fixedPinsByDay };
}

function buildDayPlansFromMap(dayRows, stopsMap, {
  startPoint,
  endPoint,
  manualOrderByDay,
  tripTheme,
  preserveOriginalOrder = false,
  fixedPinsByDay = null,
}) {
  const plans = [];
  let carryOverStartAnchor = toRouteAnchor(startPoint);

  for (const dayRow of dayRows) {
    const rawStops = stopsMap.get(dayRow.day_number) ?? [];
    const { validStops, invalidStops } = splitDayStopsForRouting(rawStops);

    if (validStops.length === 0 && invalidStops.length === 0) {
      continue;
    }

    const transportType = getDominantTransportType(
      validStops.length > 0 ? validStops : invalidStops,
    );
    const requestedOrderIds = manualOrderByDay[String(dayRow.day_number)] ?? null;
    const dayStartAnchor =
      dayRow.day_number === 1 ? toRouteAnchor(startPoint) : carryOverStartAnchor;
    const dayEndAnchor = dayRow.day_number === dayRows.length ? endPoint : null;
    const dayPins = fixedPinsByDay?.get(dayRow.day_number) ?? null;

    let routeResult;
    if (preserveOriginalOrder) {
      const clusters = transportType === "car" ? buildWalkClusters(validStops) : [];
      const clusterByStopId = transportType === "car" ? buildClusterMap(clusters) : null;
      routeResult = {
        orderedNodes: validStops,
        legs: [],
        startLeg: { distanceKm: 0, minutes: 0, kind: transportType },
        endLeg: { distanceKm: 0, minutes: 0, kind: transportType },
        clusterCount: clusters.filter((cluster) => cluster.nodes.length > 1).length,
        clusterByStopId,
        fixedStartId: dayPins?.fixedStartId ?? null,
        fixedEndId: !dayEndAnchor && validStops.length > 1 ? (dayPins?.fixedEndId ?? null) : null,
      };
    } else if (Array.isArray(requestedOrderIds)) {
      routeResult = optimizeManualDay(
        validStops,
        transportType,
        dayStartAnchor,
        dayEndAnchor,
        requestedOrderIds,
      );
    } else {
      routeResult = optimizeDayRoute(validStops, {
        transportType,
        startAnchor: dayStartAnchor,
        endAnchor: dayEndAnchor,
        fixedStartId: dayPins?.fixedStartId ?? null,
        fixedEndId: !dayEndAnchor && validStops.length > 1 ? (dayPins?.fixedEndId ?? null) : null,
      });

      if (routeResult.orderedNodes.length > 0) {
        routeResult = applyMealAndRestSlots(routeResult, {
          transportType,
          startAnchor: dayStartAnchor,
          endAnchor: dayEndAnchor,
          tripTheme,
        });
      }
    }

    plans.push({
      dayRow,
      transportType,
      dayStartAnchor,
      dayEndAnchor,
      routeResult,
      invalidDayStops: invalidStops,
    });

    const lastNode = routeResult.orderedNodes[routeResult.orderedNodes.length - 1];
    carryOverStartAnchor = toRouteAnchor(lastNode) ?? carryOverStartAnchor;
  }

  return plans;
}

async function evaluatePlansWithSegments(plans, travelRegion, segmentCache) {
  const items = [];
  let totalDistanceKm = 0;

  for (const plan of plans) {
    const routeSegments = await buildRouteSegments({
      orderedNodes: plan.routeResult.orderedNodes,
      startAnchor: plan.dayStartAnchor,
      endAnchor: plan.dayEndAnchor,
      transportType: plan.transportType,
      clusterByStopId: plan.routeResult.clusterByStopId,
      travelRegion,
      segmentCache,
    });
    const { totalDistanceKm: dayDistanceKm } = getRouteMetrics(routeSegments);
    totalDistanceKm += dayDistanceKm;
    items.push({ plan, routeSegments });
  }

  return {
    items,
    totalDistanceKm: roundTo(totalDistanceKm, 2),
  };
}

function buildLegacyVisits(orderedNodes, routeSegments) {
  const startSegment = routeSegments.find((segment) => segment.id.startsWith("start-"));
  const betweenSegments = routeSegments.filter(
    (segment) => !segment.id.startsWith("start-") && !segment.id.endsWith("-end"),
  );
  const originalStartMinutes = orderedNodes.length > 0
    ? Math.min(...orderedNodes.map((node) => parseTimeToMinutes(node.arrival_time)))
    : DEFAULT_DAY_START_MINUTE;
  let arrive = originalStartMinutes + (startSegment?.travelMinutes ?? 0);

  return orderedNodes.map((stop, index) => {
    const nextSegment = betweenSegments[index];
    const depart = arrive + Number(stop.stay_minutes ?? 0);
    const visit = {
      stop,
      arrive,
      depart,
      // Legacy clients use the outgoing leg in these two columns.
      travelMinutesFromPrev: nextSegment?.travelMinutes ?? 0,
      kmFromPrev: nextSegment?.distanceKm ?? 0,
    };
    arrive = depart + visit.travelMinutesFromPrev;
    return visit;
  });
}

async function buildLegacyPlan({ dayRows, stopRows, startPoint, theme, travelRegion }, manualOrderByDay) {
  const endPoint = null;
  const shouldAutoDistribute = Object.keys(manualOrderByDay).length === 0;

  const originalStopsMap = buildStopsByDayNumber(dayRows, stopRows);
  const redistributed = shouldAutoDistribute
    ? planRedistributedStopsByDay(dayRows, stopRows, startPoint, endPoint)
    : { stopsByDay: originalStopsMap, fixedPinsByDay: null };

  const candidatePlans = buildDayPlansFromMap(dayRows, redistributed.stopsByDay, {
    startPoint,
    endPoint,
    manualOrderByDay,
    tripTheme: theme,
    fixedPinsByDay: redistributed.fixedPinsByDay,
  });

  const segmentCache = new Map();
  const candidateEvaluated = await evaluatePlansWithSegments(
    candidatePlans,
    travelRegion,
    segmentCache,
  );
  let selectedEvaluated = candidateEvaluated;

  if (shouldAutoDistribute) {
    const originalPlans = buildDayPlansFromMap(dayRows, originalStopsMap, {
      startPoint,
      endPoint,
      manualOrderByDay,
      tripTheme: theme,
      preserveOriginalOrder: true,
      fixedPinsByDay: redistributed.fixedPinsByDay,
    });

    const originalEvaluated = await evaluatePlansWithSegments(
      originalPlans,
      travelRegion,
      segmentCache,
    );

    if (candidateEvaluated.totalDistanceKm > originalEvaluated.totalDistanceKm + 1e-6) {
      selectedEvaluated = originalEvaluated;
    }
  }

  return {
    days: selectedEvaluated.items.map(({ plan, routeSegments }) => ({
      dayRow: plan.dayRow,
      visits: buildLegacyVisits(plan.routeResult.orderedNodes, routeSegments),
      unroutedStops: plan.invalidDayStops,
      routeSegments,
      clusterCount: plan.routeResult.clusterCount,
    })),
  };
}

export async function optimizeTripRoute(userId, tripId, options = {}) {
  return runTripOptimization(userId, tripId, options, buildLegacyPlan);
}

export function reorderTrip(userId, tripId, dayNumber, stopIds) {
  return reorderWithFallback(userId, tripId, dayNumber, stopIds, { fallback: optimizeTripRoute });
}
