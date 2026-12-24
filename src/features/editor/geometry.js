function getPolygonVertices(element) {
  return Array.from({ length: element.sides }, (_, index) => {
    const angle = element.rotation + Math.PI * 2 * index / element.sides;
    return {
      x: element.x + Math.cos(angle) * element.radius,
      y: element.y + Math.sin(angle) * element.radius
    };
  });
}

function getBaseElementBounds(element) {
  if (element.type === "stroke") {
    if (!element.points.length) return { x: 0, y: 0, width: 0, height: 0 };
    const xs = element.points.map(point => point.x);
    const ys = element.points.map(point => point.y);
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  }
  if (element.type === "text") {
    const ctx = globalThis.document.createElement("canvas").getContext("2d");
    ctx.save();
    ctx.font = "18px Inter, system-ui, sans-serif";
    const width = Math.max(...element.text.split("\n").map(line => ctx.measureText(line).width));
    ctx.restore();
    return { x: element.x, y: element.y, width, height: element.text.split("\n").length * 25 };
  }
  if (["image", "formula", "graph"].includes(element.type)) {
    return { x: element.x, y: element.y, width: element.width, height: element.height };
  }
  if (element.type === "polygon") {
    return {
      x: element.x - element.radius,
      y: element.y - element.radius,
      width: element.radius * 2,
      height: element.radius * 2
    };
  }
  if (element.type === "angle") {
    const extent = Math.max(element.radius, Math.min(element.radius * .45, 70) + 22);
    return { x: element.x - extent, y: element.y - extent, width: extent * 2, height: extent * 2 };
  }
  if (element.type === "dimension-angle") {
    const extent = Math.max(element.radius, element.radius * .55 + 24);
    return { x: element.x - extent, y: element.y - extent, width: extent * 2, height: extent * 2 };
  }
  if (element.type === "dimension-length" || element.type === "dimension-radius") {
    const padding = element.type === "dimension-length" ? 40 : 20;
    return {
      x: Math.min(element.x1, element.x2) - padding,
      y: Math.min(element.y1, element.y2) - padding,
      width: Math.abs(element.x2 - element.x1) + padding * 2,
      height: Math.abs(element.y2 - element.y1) + padding * 2
    };
  }
  if (element.type === "circle") {
    const radius = Math.hypot(element.x2 - element.x1, element.y2 - element.y1);
    return { x: element.x1 - radius, y: element.y1 - radius, width: radius * 2, height: radius * 2 };
  }
  if (element.type === "ruler") {
    const padding = 30;
    return {
      x: Math.min(element.x1, element.x2) - padding,
      y: Math.min(element.y1, element.y2) - padding,
      width: Math.abs(element.x2 - element.x1) + padding * 2,
      height: Math.abs(element.y2 - element.y1) + padding * 2
    };
  }
  return {
    x: Math.min(element.x1, element.x2),
    y: Math.min(element.y1, element.y2),
    width: Math.abs(element.x2 - element.x1),
    height: Math.abs(element.y2 - element.y1)
  };
}

function getElementBounds(element) {
  const bounds = getBaseElementBounds(element);
  if (!element.transform) return bounds;
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const points = [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height }
  ].map(point => transformPoint(point, element.transform, center));
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys)
  };
}

function transformPoint(point, matrix, center) {
  const x = point.x - center.x;
  const y = point.y - center.y;
  return {
    x: center.x + matrix[0] * x + matrix[2] * y,
    y: center.y + matrix[1] * x + matrix[3] * y
  };
}

function bakeElementTransform(element) {
  if (!element.transform) return;
  const matrix = element.transform;
  const center = elementCenter(element);
  const apply = point => transformPoint(point, matrix, center);
  if (element.type === "stroke") {
    element.points = element.points.map(apply);
  } else if (["line", "arrow", "ruler", "rect", "ellipse", "circle",
    "dimension-length", "dimension-radius"].includes(element.type)) {
    const start = apply({ x: element.x1, y: element.y1 });
    const end = apply({ x: element.x2, y: element.y2 });
    element.x1 = start.x;
    element.y1 = start.y;
    element.x2 = end.x;
    element.y2 = end.y;
  } else if (element.type === "polygon") {
    const vertices = getPolygonVertices(element).map(apply);
    const origin = apply({ x: element.x, y: element.y });
    element.x = origin.x;
    element.y = origin.y;
    element.radius = Math.hypot(vertices[0].x - origin.x, vertices[0].y - origin.y);
    element.rotation = Math.atan2(vertices[0].y - origin.y, vertices[0].x - origin.x);
  } else if (element.type === "angle") {
    const origin = apply({ x: element.x, y: element.y });
    const ray = apply({
      x: element.x + Math.cos(element.angle) * element.radius,
      y: element.y + Math.sin(element.angle) * element.radius
    });
    element.x = origin.x;
    element.y = origin.y;
    element.radius = Math.hypot(ray.x - origin.x, ray.y - origin.y);
    element.angle = Math.atan2(ray.y - origin.y, ray.x - origin.x);
  } else if (element.type === "dimension-angle") {
    const origin = apply({ x: element.x, y: element.y });
    const rays = [element.ray1Angle, element.ray2Angle].map(angle => apply({
      x: element.x + Math.cos(angle) * element.radius,
      y: element.y + Math.sin(angle) * element.radius
    }));
    element.x = origin.x;
    element.y = origin.y;
    element.radius = Math.hypot(rays[0].x - origin.x, rays[0].y - origin.y);
    const angles = rays.map(ray => Math.atan2(ray.y - origin.y, ray.x - origin.x));
    [element.ray1Angle, element.ray2Angle] = matrix[0] * matrix[3] - matrix[1] * matrix[2] < 0
      ? [angles[1], angles[0]]
      : angles;
  }
  delete element.transform;
}

function inverseTransformPoint(element, point) {
  if (!element.transform) return point;
  const bounds = getBaseElementBounds(element);
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const [a, b, c, d] = element.transform;
  const determinant = a * d - b * c;
  const inverse = [d / determinant, -b / determinant, -c / determinant, a / determinant];
  return transformPoint(point, inverse, center);
}

function elementCenter(element) {
  const bounds = getBaseElementBounds(element);
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const a = polygon[index];
    const b = polygon[previous];
    if ((a.y > point.y) !== (b.y > point.y) &&
        point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function distanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - start.x - t * dx, point.y - start.y - t * dy);
}

function elementContainsFillPoint(element, point) {
  point = inverseTransformPoint(element, point);
  if (element.type === "rect") {
    const bounds = getBaseElementBounds(element);
    return point.x > bounds.x && point.x < bounds.x + bounds.width &&
      point.y > bounds.y && point.y < bounds.y + bounds.height;
  }
  if (element.type === "ellipse") {
    const bounds = getBaseElementBounds(element);
    const rx = bounds.width / 2;
    const ry = bounds.height / 2;
    return rx > 0 && ry > 0 &&
      ((point.x - bounds.x - rx) / rx) ** 2 + ((point.y - bounds.y - ry) / ry) ** 2 < 1;
  }
  if (element.type === "circle") {
    const radius = Math.hypot(element.x2 - element.x1, element.y2 - element.y1);
    return Math.hypot(point.x - element.x1, point.y - element.y1) < radius;
  }
  if (element.type === "polygon") return pointInPolygon(point, getPolygonVertices(element));
  if (element.type === "stroke" && element.points.length > 2) {
    const first = element.points[0];
    const last = element.points[element.points.length - 1];
    return Math.hypot(first.x - last.x, first.y - last.y) <= Math.max(6, (element.width || 3) * 2) &&
      pointInPolygon(point, element.points);
  }
  return false;
}

function moveElement(element, dx, dy) {
  if (element.type === "stroke") {
    element.points.forEach(point => {
      point.x += dx;
      point.y += dy;
    });
  } else if (element.type === "text") {
    element.x += dx;
    element.y += dy;
  } else if (["image", "formula", "graph"].includes(element.type)) {
    element.x += dx;
    element.y += dy;
  } else if (element.type === "polygon" || element.type === "angle" || element.type === "dimension-angle") {
    element.x += dx;
    element.y += dy;
  } else {
    element.x1 += dx;
    element.y1 += dy;
    element.x2 += dx;
    element.y2 += dy;
  }
}

function getEditableNodes(element) {
  if (element.type === "stroke") {
    return element.points.map((point, index) => ({ id: `point-${index}`, point }));
  }
  if (["line", "arrow", "ruler", "rect", "ellipse", "dimension-length", "dimension-radius"].includes(element.type)) {
    return [
      { id: "start", point: { x: element.x1, y: element.y1 } },
      { id: "end", point: { x: element.x2, y: element.y2 } }
    ];
  }
  if (element.type === "circle") {
    return [
      { id: "center", point: { x: element.x1, y: element.y1 } },
      { id: "radius", point: { x: element.x2, y: element.y2 } }
    ];
  }
  if (element.type === "polygon") {
    return getPolygonVertices(element).map((point, index) => ({ id: `vertex-${index}`, point }));
  }
  if (element.type === "angle") {
    return [
      { id: "vertex", point: { x: element.x, y: element.y } },
      { id: "ray", point: { x: element.x + Math.cos(element.angle) * element.radius, y: element.y + Math.sin(element.angle) * element.radius } }
    ];
  }
  if (element.type === "dimension-angle") {
    return [
      { id: "vertex", point: { x: element.x, y: element.y } },
      { id: "ray1", point: { x: element.x + Math.cos(element.ray1Angle) * element.radius, y: element.y + Math.sin(element.ray1Angle) * element.radius } },
      { id: "ray2", point: { x: element.x + Math.cos(element.ray2Angle) * element.radius, y: element.y + Math.sin(element.ray2Angle) * element.radius } }
    ];
  }
  return [];
}

function moveEditableNode(element, nodeId, point) {
  bakeElementTransform(element);
  if (element.type === "stroke") {
    const index = Number(nodeId.slice("point-".length));
    element.points[index] = { ...element.points[index], x: point.x, y: point.y };
  } else if (element.type === "circle" && nodeId === "center") {
    moveElement(element, point.x - element.x1, point.y - element.y1);
  } else if (element.type === "circle" && nodeId === "radius") {
    element.x2 = point.x;
    element.y2 = point.y;
  } else if (element.type === "polygon" && nodeId.startsWith("vertex-")) {
    element.radius = Math.max(1, Math.hypot(point.x - element.x, point.y - element.y));
    element.rotation = Math.atan2(point.y - element.y, point.x - element.x) - Number(nodeId.slice(7)) * 2 * Math.PI / element.sides;
  } else if (element.type === "angle" && nodeId === "vertex") {
    element.x = point.x;
    element.y = point.y;
  } else if (element.type === "angle" && nodeId === "ray") {
    element.radius = Math.max(1, Math.hypot(point.x - element.x, point.y - element.y));
    element.angle = Math.atan2(point.y - element.y, point.x - element.x);
  } else if (element.type === "dimension-angle" && nodeId === "vertex") {
    element.x = point.x;
    element.y = point.y;
  } else if (element.type === "dimension-angle" && (nodeId === "ray1" || nodeId === "ray2")) {
    const angle = Math.atan2(point.y - element.y, point.x - element.x);
    if (nodeId === "ray1") element.ray1Angle = angle;
    else element.ray2Angle = angle;
  } else if (nodeId === "start") {
    element.x1 = point.x;
    element.y1 = point.y;
  } else if (nodeId === "end") {
    element.x2 = point.x;
    element.y2 = point.y;
  }
}

function trimLineAt(point, elements, zoom) {
  let target = null;
  elements.forEach((element, index) => {
    if(element.locked||element.hidden)return;
    if (!["line", "arrow", "ruler"].includes(element.type)) return;
    const segment = getSnapSegments(element, index)[0];
    if (!segment) return;
    const distance = distanceToSegment(point, segment.start, segment.end);
    if (distance <= 12 / zoom && (!target || distance < target.distance)) {
      target = { element, index, segment, distance };
    }
  });
  if (!target) return false;
  const { element, index, segment: targetSegment } = target;
  const segments = elements.flatMap((candidate, owner) =>
    owner === index ? [] : getSnapSegments(candidate, owner));
  const intersections = segments
    .map(segment => intersectSegments(targetSegment, segment))
    .filter(Boolean)
    .map(intersection => ({ point: intersection, ratio: 0 }));
  const dx = targetSegment.end.x - targetSegment.start.x;
  const dy = targetSegment.end.y - targetSegment.start.y;
  const lengthSquared = dx * dx + dy * dy;
  intersections.forEach(item => {
    item.ratio = lengthSquared
      ? ((item.point.x - targetSegment.start.x) * dx + (item.point.y - targetSegment.start.y) * dy) / lengthSquared
      : 0;
  });
  const unique = intersections
    .filter(item => item.ratio > .01 && item.ratio < .99)
    .sort((a, b) => a.ratio - b.ratio)
    .filter((item, current, all) => current === 0 || Math.abs(item.ratio - all[current - 1].ratio) > .01);
  if (!unique.length) return false;
  const pointerRatio = lengthSquared
    ? ((point.x - targetSegment.start.x) * dx + (point.y - targetSegment.start.y) * dy) / lengthSquared
    : 0;
  if (unique.some(item => Math.abs(item.ratio - pointerRatio) <= .015)) return false;
  let left = unique.filter(item => item.ratio <= pointerRatio).pop();
  let right = unique.find(item => item.ratio >= pointerRatio);
  if (!left && !right) return false;
  if (!left) {
    left = { point: targetSegment.start, ratio: 0 };
  }
  if (!right) {
    right = { point: targetSegment.end, ratio: 1 };
  }

  const replacements = [];
  if (left.ratio > .01) {
    const trimmed = {
      ...element,
      x1: targetSegment.start.x,
      y1: targetSegment.start.y,
      x2: left.point.x,
      y2: left.point.y
    };
    delete trimmed.transform;
    replacements.push(trimmed);
  }
  if (right.ratio < .99) {
    const trimmed = {
      ...element,
      x1: right.point.x,
      y1: right.point.y,
      x2: targetSegment.end.x,
      y2: targetSegment.end.y
    };
    delete trimmed.transform;
    replacements.push(trimmed);
  }
  elements.splice(index, 1, ...replacements);

  return true;
}

function closestPointOnSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const denominator = dx * dx + dy * dy;
  const ratio = denominator ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / denominator)) : 0;
  return { x: start.x + dx * ratio, y: start.y + dy * ratio };
}

function getSnapSegments(element, owner) {
  const segments = [];
  const addLoop = points => points.forEach((point, index) => {
    const next = points[(index + 1) % points.length];
    if (points.length > 1) segments.push({ start: point, end: next, owner });
  });
  if (element.type === "stroke") {
    for (let index = 1; index < element.points.length; index++) {
      segments.push({ start: element.points[index - 1], end: element.points[index], owner });
    }
  } else if (["line", "arrow", "ruler"].includes(element.type)) {
    segments.push({ start: { x: element.x1, y: element.y1 }, end: { x: element.x2, y: element.y2 }, owner });
  } else if (element.type === "rect") {
    const left = Math.min(element.x1, element.x2);
    const right = Math.max(element.x1, element.x2);
    const top = Math.min(element.y1, element.y2);
    const bottom = Math.max(element.y1, element.y2);
    addLoop([{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }]);
  } else if (element.type === "polygon") {
    addLoop(getPolygonVertices(element));
  } else if (element.type === "circle" || element.type === "ellipse") {
    const bounds = getBaseElementBounds(element);
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const rx = bounds.width / 2;
    const ry = bounds.height / 2;
    const points = Array.from({ length: 32 }, (_, index) => {
      const angle = Math.PI * 2 * index / 32;
      return { x: center.x + Math.cos(angle) * rx, y: center.y + Math.sin(angle) * ry };
    });
    addLoop(points);
  } else if (element.type === "angle") {
    const vertex = { x: element.x, y: element.y };
    segments.push(
      { start: vertex, end: { x: element.x + element.radius, y: element.y }, owner },
      {
        start: vertex,
        end: {
          x: element.x + element.radius * Math.cos(element.angle),
          y: element.y + element.radius * Math.sin(element.angle)
        },
        owner
      }
    );
  } else if (element.type === "dimension-length" || element.type === "dimension-radius") {
    segments.push({ start: { x: element.x1, y: element.y1 }, end: { x: element.x2, y: element.y2 }, owner });
  } else if (element.type === "dimension-angle") {
    segments.push(
      { start: { x: element.x, y: element.y }, end: { x: element.x + Math.cos(element.ray1Angle) * element.radius, y: element.y + Math.sin(element.ray1Angle) * element.radius }, owner },
      { start: { x: element.x, y: element.y }, end: { x: element.x + Math.cos(element.ray2Angle) * element.radius, y: element.y + Math.sin(element.ray2Angle) * element.radius }, owner }
    );
  }
  if (!element.transform) return segments;
  const center = elementCenter(element);
  return segments.map(segment => ({
    ...segment,
    start: transformPoint(segment.start, element.transform, center),
    end: transformPoint(segment.end, element.transform, center)
  }));
}

function intersectSegments(first, second) {
  const x1 = first.start.x;
  const y1 = first.start.y;
  const x2 = first.end.x;
  const y2 = first.end.y;
  const x3 = second.start.x;
  const y3 = second.start.y;
  const x4 = second.end.x;
  const y4 = second.end.y;
  const denominator = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(denominator) < 1e-8) return null;
  const firstCross = x1 * y2 - y1 * x2;
  const secondCross = x3 * y4 - y3 * x4;
  const point = {
    x: (firstCross * (x3 - x4) - (x1 - x2) * secondCross) / denominator,
    y: (firstCross * (y3 - y4) - (y1 - y2) * secondCross) / denominator
  };
  const within = (value, a, b) => value >= Math.min(a, b) - 1e-6 && value <= Math.max(a, b) + 1e-6;
  return within(point.x, x1, x2) && within(point.y, y1, y2) &&
    within(point.x, x3, x4) && within(point.y, y3, y4) ? point : null;
}

function getSnappedPoint(point, elements, zoom, snapOptions) {
  const candidates = [];
  const segments = [];
  const addCandidate = (candidate, element) => {
    candidates.push(element?.transform
      ? transformPoint(candidate, element.transform, elementCenter(element))
      : candidate);
  };
  elements.forEach((element, index) => {
    if (snapOptions.endpoints) {
      if (element.type === "stroke" && element.points.length) {
        addCandidate(element.points[0], element);
        addCandidate(element.points[element.points.length - 1], element);
      } else if (["line", "arrow", "ruler", "circle", "dimension-length", "dimension-radius"].includes(element.type)) {
        addCandidate({ x: element.x1, y: element.y1 }, element);
        addCandidate({ x: element.x2, y: element.y2 }, element);
      } else if (element.type === "rect") {
        const bounds = getBaseElementBounds(element);
        addCandidate({ x: bounds.x, y: bounds.y }, element);
        addCandidate({ x: bounds.x + bounds.width, y: bounds.y }, element);
        addCandidate({ x: bounds.x + bounds.width, y: bounds.y + bounds.height }, element);
        addCandidate({ x: bounds.x, y: bounds.y + bounds.height }, element);
      } else if (element.type === "polygon") {
        getPolygonVertices(element).forEach(candidate => addCandidate(candidate, element));
      } else if (element.type === "angle") {
        addCandidate({ x: element.x, y: element.y }, element);
        addCandidate({
          x: element.x + element.radius * Math.cos(element.angle),
          y: element.y + element.radius * Math.sin(element.angle)
        }, element);
      } else if (element.type === "dimension-angle") {
        addCandidate({ x: element.x, y: element.y }, element);
        addCandidate({
          x: element.x + Math.cos(element.ray1Angle) * element.radius,
          y: element.y + Math.sin(element.ray1Angle) * element.radius
        }, element);
        addCandidate({
          x: element.x + Math.cos(element.ray2Angle) * element.radius,
          y: element.y + Math.sin(element.ray2Angle) * element.radius
        }, element);
      }
    }
    if (snapOptions.centers && element.type !== "stroke") {
      const bounds = getElementBounds(element);
      addCandidate({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }, element);
    }
    if (snapOptions.strokeEdges || snapOptions.intersections) {
      for (const segment of getSnapSegments(element, index)) {
        if (segments.length >= 240) break;
        segments.push(segment);
      }
    }
  });
  if (snapOptions.strokeEdges) {
    segments.forEach(segment => addCandidate(closestPointOnSegment(point, segment.start, segment.end)));
  }
  if (snapOptions.intersections) {
    for (let first = 0; first < segments.length; first++) {
      for (let second = first + 1; second < segments.length; second++) {
        if (segments[first].owner === segments[second].owner) continue;
        const intersection = intersectSegments(segments[first], segments[second]);
        if (intersection) addCandidate(intersection);
      }
    }
  }
  const nearest = candidates.reduce((best, candidate) => {
    const distance = Math.hypot(point.x - candidate.x, point.y - candidate.y);
    return distance < best.distance ? { point: candidate, distance } : best;
  }, { point, distance: 12 / zoom });
  return nearest.point;
}

function eraseStrokeAt(stroke, point, radius) {
  const points = stroke.points;
  if (points.length === 1) {
    return Math.hypot(points[0].x - point.x, points[0].y - point.y) < radius
      ? { elements: [], changed: true }
      : { elements: [stroke], changed: false };
  }
  const runs = [];
  let current = [];
  let changed = false;
  const append = value => {
    const last = current[current.length - 1];
    if (!last || Math.hypot(value.x - last.x, value.y - last.y) > 1e-4) current.push(value);
  };
  const flush = () => {
    if (current.length > 1) runs.push(current);
    current = [];
  };
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1];
    const end = points[index];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const fx = start.x - point.x;
    const fy = start.y - point.y;
    const lengthSquared = dx * dx + dy * dy;
    const cuts = [0, 1];
    if (lengthSquared > 0) {
      const projection = -(fx * dx + fy * dy) / lengthSquared;
      const closest = {
        x: start.x + Math.max(0, Math.min(1, projection)) * dx,
        y: start.y + Math.max(0, Math.min(1, projection)) * dy
      };
      if (Math.hypot(closest.x - point.x, closest.y - point.y) < radius) changed = true;
      const b = 2 * (fx * dx + fy * dy);
      const c = fx * fx + fy * fy - radius * radius;
      const discriminant = b * b - 4 * lengthSquared * c;
      if (discriminant > 0) {
        const root = Math.sqrt(discriminant);
        const first = (-b - root) / (2 * lengthSquared);
        const second = (-b + root) / (2 * lengthSquared);
        if (first > 0 && first < 1) cuts.push(first);
        if (second > 0 && second < 1) cuts.push(second);
      }
    } else if (Math.hypot(start.x - point.x, start.y - point.y) < radius) {
      changed = true;
    }
    cuts.sort((a, b) => a - b);
    for (let cut = 1; cut < cuts.length; cut++) {
      const from = cuts[cut - 1];
      const to = cuts[cut];
      const middle = (from + to) / 2;
      const midpoint = { x: start.x + dx * middle, y: start.y + dy * middle };
      if (Math.hypot(midpoint.x - point.x, midpoint.y - point.y) < radius) {
        changed = true;
        flush();
      } else {
        append({ x: start.x + dx * from, y: start.y + dy * from });
        append({ x: start.x + dx * to, y: start.y + dy * to });
      }
    }
  }
  flush();
  return changed
    ? { elements: runs.map(run => ({ ...stroke, points: run })), changed: true }
    : { elements: [stroke], changed: false };
}
export { getEditableNodes, moveEditableNode, elementContainsFillPoint, pointInPolygon, getSnappedPoint, trimLineAt, eraseStrokeAt, bakeElementTransform, getElementBounds };
