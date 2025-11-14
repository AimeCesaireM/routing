const svgNS = "http://www.w3.org/2000/svg";

const canvas = document.getElementById("graphCanvas");
const modeAddNodeBtn = document.getElementById("modeAddNode");
const modeAddEdgeBtn = document.getElementById("modeAddEdge");
const modeMoveBtn = document.getElementById("modeMove");
const deleteSelectionBtn = document.getElementById("deleteSelection");
const clearGraphBtn = document.getElementById("clearGraph");
const sourceSelect = document.getElementById("sourceSelect");
const destinationSelect = document.getElementById("destinationSelect");
const packetCountInput = document.getElementById("packetCount");
const algorithmSelect = document.getElementById("algorithmSelect");
const simulateButton = document.getElementById("simulateButton");
const resultsContent = document.getElementById("resultsContent");

const state = {
  nodes: [],
  edges: [],
  nextNodeId: 1,
  nextEdgeId: 1,
  mode: "move",
  selectedNodeId: null,
  edgeCreation: {
    startNodeId: null,
  },
  highlightedEdges: new Set(),
  dragging: null,
  animation: null,
  layers: {
    edge: null,
    node: null,
    packet: null,
  },
  domNodes: new Map(),
  domEdges: new Map(),
  toast: null,
  toastTimeoutId: null,
};

function init() {
  ensureLayers();
  ensureToast();
  wireUI();
  setMode("move");
  render();
  updateNodeSelectors();
  updateResultsMessage("message", "Build a graph, configure the simulation, and press Start Simulation.");
}

/**
 * UI wiring
 */
function wireUI() {
  modeAddNodeBtn.addEventListener("click", () => setMode("addNode"));
  modeAddEdgeBtn.addEventListener("click", () => setMode("addEdge"));
  modeMoveBtn.addEventListener("click", () => setMode("move"));

  deleteSelectionBtn.addEventListener("click", () => deleteSelection());
  clearGraphBtn.addEventListener("click", () => clearGraph());

  simulateButton.addEventListener("click", () => runSimulation());

  packetCountInput.addEventListener("change", () => {
    const sanitized = sanitizePacketCount(packetCountInput.value);
    packetCountInput.value = sanitized;
  });

  sourceSelect.addEventListener("change", () => {
    render();
  });

  destinationSelect.addEventListener("change", () => {
    render();
  });

  canvas.addEventListener("pointerdown", (evt) => {
    if (evt.button !== 0) return;
    if (evt.target !== canvas) {
      return;
    }
    if (state.mode === "addNode") {
      const { x, y } = getSVGPoint(evt);
      addNode({ x, y });
      render();
      updateNodeSelectors();
      showToast("Node added.");
    } else if (state.mode === "addEdge") {
      if (state.edgeCreation.startNodeId) {
        state.edgeCreation.startNodeId = null;
        render();
        showToast("Edge creation cancelled.");
      }
    } else if (state.mode === "move") {
      selectNode(null);
    }
  });

  window.addEventListener("pointermove", handlePointerMove);
  window.addEventListener("pointerup", handlePointerUp);
}

/**
 * Mode helpers
 */
function setMode(mode) {
  state.mode = mode;
  modeAddNodeBtn.classList.toggle("active", mode === "addNode");
  modeAddEdgeBtn.classList.toggle("active", mode === "addEdge");
  modeMoveBtn.classList.toggle("active", mode === "move");

  if (mode !== "addEdge" && state.edgeCreation.startNodeId) {
    state.edgeCreation.startNodeId = null;
    render();
  }
}

function sanitizePacketCount(value) {
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed < 1) return 1;
  if (parsed > 8) return 8;
  return parsed;
}

/**
 * Graph mutations
 */
function addNode(position) {
  const id = `N${state.nextNodeId++}`;
  const node = {
    id,
    label: id,
    x: clamp(position.x, 30, 930),
    y: clamp(position.y, 30, 510),
  };
  state.nodes.push(node);
  selectNode(node.id);
}

function deleteSelection() {
  const nodeId = state.selectedNodeId;
  if (!nodeId) {
    showToast("Select a node to delete.", true);
    return;
  }

  stopAnimation();
  const nodeIndex = state.nodes.findIndex((node) => node.id === nodeId);
  if (nodeIndex === -1) return;
  state.nodes.splice(nodeIndex, 1);
  state.edges = state.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId);

  if (sourceSelect.value === nodeId) sourceSelect.value = "";
  if (destinationSelect.value === nodeId) destinationSelect.value = "";

  state.selectedNodeId = null;
  state.highlightedEdges.clear();
  render();
  updateNodeSelectors();
  clearPackets();
  updateResultsMessage("message", "Node deleted. Configure and run a new simulation.");
}

function clearGraph() {
  state.nodes = [];
  state.edges = [];
  state.nextNodeId = 1;
  state.nextEdgeId = 1;
  state.selectedNodeId = null;
  state.highlightedEdges.clear();
  state.edgeCreation.startNodeId = null;
  stopAnimation();
  clearPackets();
  render();
  updateNodeSelectors();
  updateResultsMessage("message", "Graph cleared. Start building a new topology.");
  showToast("Graph cleared.");
}

function addEdge(sourceId, targetId, weight = 1) {
  const edgeId = `E${state.nextEdgeId++}`;
  state.edges.push({
    id: edgeId,
    source: sourceId,
    target: targetId,
    weight,
  });
}

/**
 * Selection helpers
 */
function selectNode(nodeId) {
  state.selectedNodeId = nodeId;
  render();
}

/**
 * Rendering
 */
function ensureLayers() {
  if (!state.layers.edge) {
    state.layers.edge = document.createElementNS(svgNS, "g");
    state.layers.edge.classList.add("edge-layer");
    canvas.appendChild(state.layers.edge);
  }
  if (!state.layers.node) {
    state.layers.node = document.createElementNS(svgNS, "g");
    state.layers.node.classList.add("node-layer");
    canvas.appendChild(state.layers.node);
  }
  if (!state.layers.packet) {
    state.layers.packet = document.createElementNS(svgNS, "g");
    state.layers.packet.classList.add("packet-layer");
    canvas.appendChild(state.layers.packet);
  }
}

function render() {
  ensureLayers();
  renderEdges();
  renderNodes();
}

function renderEdges() {
  const { edge } = state.layers;
  edge.replaceChildren();
  state.domEdges.clear();

  state.edges.forEach((edgeData) => {
    const sourceNode = getNode(edgeData.source);
    const targetNode = getNode(edgeData.target);
    if (!sourceNode || !targetNode) return;

    const edgeGroup = document.createElementNS(svgNS, "g");
    edgeGroup.classList.add("edge-group");

    const line = document.createElementNS(svgNS, "line");
    line.classList.add("edge-line");
    line.setAttribute("x1", sourceNode.x);
    line.setAttribute("y1", sourceNode.y);
    line.setAttribute("x2", targetNode.x);
    line.setAttribute("y2", targetNode.y);

    const key = createEdgeKey(edgeData.source, edgeData.target);
    if (state.highlightedEdges.has(key)) {
      line.classList.add("highlight");
    }

    const label = document.createElementNS(svgNS, "text");
    label.classList.add("edge-weight-label");
    const midPoint = midpoint(sourceNode, targetNode);
    label.setAttribute("x", midPoint.x);
    label.setAttribute("y", midPoint.y);
    label.textContent = edgeData.weight.toString();

    edgeGroup.append(line, label);
    state.layers.edge.appendChild(edgeGroup);
    state.domEdges.set(edgeData.id, { line, label });
  });
}

function renderNodes() {
  const { node } = state.layers;
  node.replaceChildren();
  state.domNodes.clear();

  state.nodes.forEach((nodeData) => {
    const group = document.createElementNS(svgNS, "g");
    group.classList.add("node-group");
    group.dataset.nodeId = nodeData.id;
    group.setAttribute("transform", `translate(${nodeData.x}, ${nodeData.y})`);

    const circle = document.createElementNS(svgNS, "circle");
    circle.classList.add("node-circle");
    if (state.selectedNodeId === nodeData.id) {
      circle.classList.add("selected");
    }
    if (sourceSelect.value === nodeData.id) {
      circle.classList.add("source");
    }
    if (destinationSelect.value === nodeData.id) {
      circle.classList.add("destination");
    }
    if (state.edgeCreation.startNodeId === nodeData.id) {
      circle.classList.add("edge-anchor");
    }

    const label = document.createElementNS(svgNS, "text");
    label.classList.add("node-label");
    label.textContent = nodeData.label;

    group.append(circle, label);

    group.addEventListener("pointerdown", (evt) => handleNodePointerDown(evt, nodeData.id));

    node.appendChild(group);
    state.domNodes.set(nodeData.id, {
      group,
      circle,
      label,
    });
  });
}

/**
 * Node interaction handlers
 */
function handleNodePointerDown(evt, nodeId) {
  if (evt.button !== 0) return;
  evt.stopPropagation();
  selectNode(nodeId);
  if (state.mode === "move") {
    beginNodeDrag(evt, nodeId);
  } else if (state.mode === "addEdge") {
    processEdgeCreation(nodeId);
  }
}

function beginNodeDrag(evt, nodeId) {
  const node = getNode(nodeId);
  if (!node) return;
  const point = getSVGPoint(evt);
  state.dragging = {
    nodeId,
    pointerId: evt.pointerId,
    offsetX: point.x - node.x,
    offsetY: point.y - node.y,
  };

  try {
    evt.target.setPointerCapture(evt.pointerId);
  } catch (_) {
    // ignore pointer capture errors
  }
}

function handlePointerMove(evt) {
  if (!state.dragging) return;
  if (evt.pointerId !== state.dragging.pointerId) return;
  const node = getNode(state.dragging.nodeId);
  if (!node) return;
  const point = getSVGPoint(evt);
  const newX = clamp(point.x - state.dragging.offsetX, 30, 930);
  const newY = clamp(point.y - state.dragging.offsetY, 30, 510);
  updateNodePosition(node.id, newX, newY);
}

function handlePointerUp(evt) {
  if (!state.dragging) return;
  if (evt.pointerId !== state.dragging.pointerId) return;

  state.dragging = null;
}

function updateNodePosition(nodeId, x, y) {
  const node = getNode(nodeId);
  if (!node) return;
  node.x = x;
  node.y = y;

  const nodeDom = state.domNodes.get(nodeId);
  if (nodeDom) {
    nodeDom.group.setAttribute("transform", `translate(${x}, ${y})`);
  }

  state.edges
    .filter((edge) => edge.source === nodeId || edge.target === nodeId)
    .forEach((edge) => {
      const sourceNode = getNode(edge.source);
      const targetNode = getNode(edge.target);
      const dom = state.domEdges.get(edge.id);
      if (!sourceNode || !targetNode || !dom) return;
      dom.line.setAttribute("x1", sourceNode.x);
      dom.line.setAttribute("y1", sourceNode.y);
      dom.line.setAttribute("x2", targetNode.x);
      dom.line.setAttribute("y2", targetNode.y);
      const midPoint = midpoint(sourceNode, targetNode);
      dom.label.setAttribute("x", midPoint.x);
      dom.label.setAttribute("y", midPoint.y);
    });
}

function processEdgeCreation(nodeId) {
  const startNode = state.edgeCreation.startNodeId;
  if (!startNode) {
    state.edgeCreation.startNodeId = nodeId;
    render();
    showToast("Select a second node to complete the edge.");
    return;
  }

  if (startNode === nodeId) {
    showToast("Choose a different node to complete the edge.", true);
    return;
  }

  if (edgeExists(startNode, nodeId)) {
    showToast("An edge between these nodes already exists.", true);
    state.edgeCreation.startNodeId = null;
    render();
    return;
  }

  let weight = 1;
  const weightInput = window.prompt("Enter edge weight (positive number).", "1");
  if (weightInput === null) {
    state.edgeCreation.startNodeId = null;
    render();
    showToast("Edge creation cancelled.");
    return;
  }
  const parsedWeight = Number(weightInput);
  if (!Number.isNaN(parsedWeight) && parsedWeight > 0) {
    weight = parsedWeight;
  } else {
    showToast("Invalid weight. Using 1.", true);
  }

  addEdge(startNode, nodeId, weight);
  state.edgeCreation.startNodeId = null;
  render();
  showToast(`Edge added with weight ${weight}.`);
}

/**
 * Simulation
 */
function runSimulation() {
  if (state.nodes.length === 0) {
    showToast("Add nodes before starting the simulation.", true);
    return;
  }

  const sourceId = sourceSelect.value;
  const destinationId = destinationSelect.value;
  if (!sourceId || !destinationId) {
    showToast("Select both a source and destination node.", true);
    return;
  }

  if (sourceId === destinationId) {
    showToast("Source and destination must be different nodes.", true);
    return;
  }

  const packetCount = sanitizePacketCount(packetCountInput.value);
  packetCountInput.value = packetCount;

  const algorithm = algorithmSelect.value;
  const algorithmLabel = algorithmSelect.options[algorithmSelect.selectedIndex]?.text ?? "Selected Algorithm";

  const graph = buildAdjacency();
  stopAnimation();
  clearPackets();

  let paths = [];
  let toastMessage = "Simulation started.";
  let toastIsError = false;
  if (algorithm === "random") {
    for (let i = 0; i < packetCount; i += 1) {
      const path = randomDFSPath(graph, sourceId, destinationId);
      if (!path) {
        updateResultsMessage("error", "No path found using Random Walk. Try a different algorithm or adjust the graph.");
        showToast("No path found for at least one packet.", true);
        state.highlightedEdges.clear();
        render();
        return;
      }
      paths.push(path);
    }
  } else if (algorithm === "dijkstra") {
    const path = dijkstraShortestPath(graph, sourceId, destinationId);
    if (!path) {
      updateResultsMessage("error", "No path found using Dijkstra. Ensure the graph is connected.");
      showToast("No path found.", true);
      state.highlightedEdges.clear();
      render();
      return;
    }
    paths = Array.from({ length: packetCount }, () => [...path]);
  } else if (algorithm === "flood") {
    const floodPaths = floodingPaths(graph, sourceId, destinationId, packetCount);
    if (floodPaths.length === 0) {
      updateResultsMessage("error", "No delivery path found using Flooding. Ensure the destination is reachable.");
      showToast("Flooding could not reach the destination.", true);
      state.highlightedEdges.clear();
      render();
      return;
    }
    paths = floodPaths.map((path) => [...path]);
    if (paths.length < packetCount) {
      toastMessage = `Flooding delivered ${paths.length} of ${packetCount} packets.`;
    } else {
      toastMessage = "Flooding broadcast completed.";
    }
  } else {
    const path = bfsShortestPath(graph, sourceId, destinationId);
    if (!path) {
      updateResultsMessage("error", "No path found using BFS. Ensure the graph is connected.");
      showToast("No path found.", true);
      state.highlightedEdges.clear();
      render();
      return;
    }
    paths = Array.from({ length: packetCount }, () => [...path]);
  }

  setHighlightedEdges(paths);
  render();
  animatePackets(paths);
  renderResults(paths, {
    sourceId,
    destinationId,
    algorithmLabel,
    requestedCount: packetCount,
  });
  showToast(toastMessage, toastIsError);
}

function buildAdjacency() {
  const adjacency = new Map();
  state.nodes.forEach((node) => {
    adjacency.set(node.id, []);
  });

  state.edges.forEach((edge) => {
    if (!adjacency.has(edge.source)) adjacency.set(edge.source, []);
    if (!adjacency.has(edge.target)) adjacency.set(edge.target, []);
    adjacency.get(edge.source).push({ id: edge.target, weight: edge.weight });
    adjacency.get(edge.target).push({ id: edge.source, weight: edge.weight });
  });

  return adjacency;
}

function bfsShortestPath(graph, start, goal) {
  const queue = [start];
  const visited = new Set([start]);
  const parent = new Map([[start, null]]);

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === goal) break;
    const neighbors = graph.get(current) ?? [];
    neighbors.forEach((neighbor) => {
      if (!visited.has(neighbor.id)) {
        visited.add(neighbor.id);
        parent.set(neighbor.id, current);
        queue.push(neighbor.id);
      }
    });
  }

  if (!parent.has(goal)) return null;
  return reconstructPath(parent, goal);
}

function dijkstraShortestPath(graph, start, goal) {
  const distances = new Map();
  const parent = new Map();
  const visited = new Set();

  graph.forEach((_, nodeId) => {
    distances.set(nodeId, Infinity);
  });
  distances.set(start, 0);
  parent.set(start, null);

  while (visited.size < graph.size) {
    let current = null;
    let minDistance = Infinity;

    distances.forEach((distance, nodeId) => {
      if (!visited.has(nodeId) && distance < minDistance) {
        minDistance = distance;
        current = nodeId;
      }
    });

    if (current === null) break;
    if (current === goal) break;

    visited.add(current);

    const neighbors = graph.get(current) ?? [];
    neighbors.forEach((neighbor) => {
      const alt = distances.get(current) + neighbor.weight;
      if (alt < distances.get(neighbor.id)) {
        distances.set(neighbor.id, alt);
        parent.set(neighbor.id, current);
      }
    });
  }

  if (!parent.has(goal)) return null;
  return reconstructPath(parent, goal);
}

function floodingPaths(graph, start, goal, limit) {
  if (limit <= 0) {
    return [];
  }

  const deliveries = [];
  const queue = [[start]];
  let expansions = 0;
  const expansionLimit = 4096;

  while (queue.length > 0 && deliveries.length < limit) {
    if (expansions >= expansionLimit) {
      break;
    }
    expansions += 1;

    const path = queue.shift();
    const current = path[path.length - 1];

    if (current === goal) {
      deliveries.push(path);
      continue;
    }

    const neighbors = graph.get(current) ?? [];
    neighbors.forEach((neighbor) => {
      if (path.includes(neighbor.id)) {
        return;
      }
      queue.push([...path, neighbor.id]);
    });
  }

  return deliveries;
}

function randomDFSPath(graph, start, goal) {
  const maxAttempts = 60;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const path = randomDFS(graph, start, goal, new Set(), []);
    if (path) {
      return path;
    }
  }
  return null;
}

function randomDFS(graph, current, goal, visited, path) {
  visited.add(current);
  path.push(current);

  if (current === goal) {
    return [...path];
  }

  const neighbors = [...(graph.get(current) ?? [])];
  shuffle(neighbors);

  for (const neighbor of neighbors) {
    if (!visited.has(neighbor.id)) {
      const result = randomDFS(graph, neighbor.id, goal, visited, path);
      if (result) {
        return result;
      }
    }
  }

  path.pop();
  visited.delete(current);
  return null;
}

function reconstructPath(parentMap, goal) {
  const path = [];
  let current = goal;
  while (current !== null && parentMap.has(current)) {
    path.unshift(current);
    current = parentMap.get(current);
  }
  if (current === null) {
    return path;
  }
  return null;
}

function setHighlightedEdges(paths) {
  const highlights = new Set();
  paths.forEach((path) => {
    for (let i = 0; i < path.length - 1; i += 1) {
      highlights.add(createEdgeKey(path[i], path[i + 1]));
    }
  });
  state.highlightedEdges = highlights;
}

function animatePackets(paths) {
  const packets = [];
  const baseDelay = 220; // ms delay between packet launches
  const speed = 140; // px per second

  paths.forEach((path, index) => {
    const segments = buildSegments(path);
    if (segments.length === 0) return;
    const packetEl = document.createElementNS(svgNS, "circle");
    packetEl.classList.add("packet-dot");
    packetEl.setAttribute("cx", segments[0].from.x);
    packetEl.setAttribute("cy", segments[0].from.y);
    state.layers.packet.appendChild(packetEl);

    packets.push({
      element: packetEl,
      segments,
      segmentIndex: 0,
      distanceAlongSegment: 0,
      delay: index * baseDelay,
      done: false,
    });
  });

  if (packets.length === 0) return;

  const animation = {
    packets,
    lastTimestamp: null,
    startTime: null,
    rafId: null,
  };
  state.animation = animation;

  const step = (timestamp) => {
    if (!state.animation || state.animation !== animation) return;

    if (animation.startTime === null) {
      animation.startTime = timestamp;
    }

    if (animation.lastTimestamp === null) {
      animation.lastTimestamp = timestamp;
    }

    const deltaMs = timestamp - animation.lastTimestamp;
    animation.lastTimestamp = timestamp;

    let allDone = true;

    animation.packets.forEach((packet) => {
      if (packet.done) return;
      const elapsed = timestamp - animation.startTime;
      if (elapsed < packet.delay) {
        allDone = false;
        return;
      }

      let distanceToTravel = (deltaMs / 1000) * speed;

      while (distanceToTravel > 0 && !packet.done) {
        const segment = packet.segments[packet.segmentIndex];
        if (!segment) {
          packet.done = true;
          break;
        }
        const remaining = segment.length - packet.distanceAlongSegment;
        if (distanceToTravel >= remaining) {
          packet.distanceAlongSegment = 0;
          packet.segmentIndex += 1;
          distanceToTravel -= remaining;
          if (packet.segmentIndex >= packet.segments.length) {
            packet.done = true;
            packet.element.setAttribute("cx", segment.to.x);
            packet.element.setAttribute("cy", segment.to.y);
          } else {
            const nextSegment = packet.segments[packet.segmentIndex];
            packet.element.setAttribute("cx", nextSegment.from.x);
            packet.element.setAttribute("cy", nextSegment.from.y);
          }
        } else {
          packet.distanceAlongSegment += distanceToTravel;
          const progress = packet.distanceAlongSegment / segment.length;
          const x = segment.from.x + segment.dx * progress;
          const y = segment.from.y + segment.dy * progress;
          packet.element.setAttribute("cx", x);
          packet.element.setAttribute("cy", y);
          distanceToTravel = 0;
        }
      }

      if (!packet.done) {
        allDone = false;
      }
    });

    if (!allDone) {
      animation.rafId = requestAnimationFrame(step);
    } else {
      state.animation = null;
    }
  };

  animation.rafId = requestAnimationFrame(step);
}

function buildSegments(path) {
  const segments = [];
  for (let i = 0; i < path.length - 1; i += 1) {
    const from = getNode(path[i]);
    const to = getNode(path[i + 1]);
    if (!from || !to) continue;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    segments.push({
      from,
      to,
      dx,
      dy,
      length,
    });
  }
  return segments;
}

function renderResults(paths, meta) {
  const hopCounts = paths.map((path) => Math.max(path.length - 1, 0));
  const totalHops = hopCounts.reduce((sum, hops) => sum + hops, 0);
  const maxHops = hopCounts.length > 0 ? Math.max(...hopCounts) : 0;
  const minHops = hopCounts.length > 0 ? Math.min(...hopCounts) : 0;
  const averageHops = hopCounts.length > 0 ? (totalHops / hopCounts.length).toFixed(2) : "0.00";
  const requestedCount = Math.max(meta?.requestedCount ?? paths.length, paths.length);
  const shortfall = Math.max(requestedCount - paths.length, 0);

  const rows = paths
    .map(
      (path, index) => `
        <tr>
          <td>Packet ${index + 1}</td>
          <td>${hopCounts[index]}</td>
          <td>${path.join(" → ")}</td>
        </tr>
      `
    )
    .join("");

  resultsContent.innerHTML = `
    <div>
      <strong>${meta.algorithmLabel}</strong> from <code>${meta.sourceId}</code> to <code>${meta.destinationId}</code>
    </div>
    <table>
      <thead>
        <tr>
          <th>Packet</th>
          <th>Hops</th>
          <th>Route</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
    <div>
      <strong>Totals:</strong>
      <span>Deliveries: ${paths.length}/${requestedCount}</span> ·
      <span>Total hops: ${totalHops}</span> ·
      <span>Average hops: ${averageHops}</span> ·
      <span>Min hops: ${minHops}</span> ·
      <span>Max hops: ${maxHops}</span>
    </div>
    ${shortfall > 0 ? `<div class="message">Delivered ${paths.length} of ${requestedCount} requested packets. Remaining copies did not reach the destination with the current topology.</div>` : ""}
  `;
}

function updateResultsMessage(type, message) {
  resultsContent.innerHTML = `<div class="${type}">${message}</div>`;
}

/**
 * Animation helpers
 */
function stopAnimation() {
  if (state.animation?.rafId) {
    cancelAnimationFrame(state.animation.rafId);
  }
  state.animation = null;
}

function clearPackets() {
  if (state.layers.packet) {
    state.layers.packet.replaceChildren();
  }
}

/**
 * Utility helpers
 */
function ensureToast() {
  let toast = document.querySelector(".toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.classList.add("toast");
    document.body.appendChild(toast);
  }
  state.toast = toast;
}

function showToast(message, isError = false) {
  if (!state.toast) return;
  state.toast.textContent = message;
  state.toast.classList.toggle("error", isError);
  state.toast.classList.add("visible");

  if (state.toastTimeoutId) {
    clearTimeout(state.toastTimeoutId);
  }
  state.toastTimeoutId = setTimeout(() => {
    state.toast?.classList.remove("visible");
    state.toastTimeoutId = null;
  }, 2800);
}

function updateNodeSelectors() {
  const nodeIds = state.nodes.map((node) => node.id);
  const selects = [sourceSelect, destinationSelect];
  selects.forEach((select) => {
    const previousValue = select.value;
    select.replaceChildren();

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Select node";
    placeholder.disabled = true;
    if (!nodeIds.includes(previousValue)) {
      placeholder.selected = true;
    }
    select.appendChild(placeholder);

    nodeIds.forEach((id) => {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = id;
      if (id === previousValue) {
        option.selected = true;
      }
      select.appendChild(option);
    });
  });
}

function getNode(id) {
  return state.nodes.find((node) => node.id === id) ?? null;
}

function edgeExists(a, b) {
  const key = createEdgeKey(a, b);
  return state.edges.some((edge) => createEdgeKey(edge.source, edge.target) === key);
}

function createEdgeKey(a, b) {
  return [a, b].sort().join("::");
}

function midpoint(a, b) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  };
}

function getSVGPoint(evt) {
  const point = canvas.createSVGPoint();
  point.x = evt.clientX;
  point.y = evt.clientY;
  return point.matrixTransform(canvas.getScreenCTM().inverse());
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function shuffle(array) {
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

window.addEventListener("DOMContentLoaded", init);
