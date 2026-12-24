import { parse, type EvalFunction, type MathNode } from "mathjs";
import { CanvasElementSchema, type CanvasElement } from "../../domain/models";
import type { Point } from "../../rendering/coordinates";

export type GraphType = "cartesian" | "parametric" | "polar";

export interface GraphOptions {
  type: GraphType;
  showTable?: boolean;
  series?:string;
  pointTable?:string;
  expression: string;
  secondExpression: string;
  domainMin: number;
  domainMax: number;
  yMin: number;
  yMax: number;
}

const supportedFunctions = new Set([
  "sin", "cos", "tan", "asin", "acos", "atan", "atan2", "sinh", "cosh", "tanh",
  "sqrt", "abs", "exp", "log", "log10", "log2", "min", "max", "floor", "ceil", "round", "sign",
]);
const supportedOperators = new Set(["+", "-", "*", "/", "^", "%", "mod"]);

function isMathNode(value: unknown): value is MathNode {
  return typeof value === "object" && value !== null && "type" in value &&
    "compile" in value && typeof value.compile === "function";
}

function validateExpressionNode(node: MathNode, variable: string): boolean {
  if (node.type === "ConstantNode" && "value" in node) {
    return typeof node.value === "number" && Number.isFinite(node.value);
  }
  if (node.type === "SymbolNode" && "name" in node) {
    return typeof node.name === "string" && (node.name === variable || (variable==="xy" && ["x","y"].includes(node.name)) || node.name === "pi" || node.name === "e");
  }
  if (node.type === "ParenthesisNode" && "content" in node) {
    return isMathNode(node.content) && validateExpressionNode(node.content, variable);
  }
  if (node.type === "OperatorNode" && "op" in node && "args" in node) {
    return typeof node.op === "string" && supportedOperators.has(node.op) &&
      Array.isArray(node.args) && node.args.every(argument =>
        isMathNode(argument) && validateExpressionNode(argument, variable),
      );
  }
  if (node.type === "FunctionNode" && "fn" in node && "args" in node) {
    const functionNode = node.fn;
    return typeof functionNode === "object" && functionNode !== null &&
      "name" in functionNode && typeof functionNode.name === "string" &&
      supportedFunctions.has(functionNode.name) &&
      "isSymbolNode" in functionNode && functionNode.isSymbolNode === true &&
      Array.isArray(node.args) && node.args.every(argument =>
        isMathNode(argument) && validateExpressionNode(argument, variable),
      );
  }
  return false;
}

function compileExpression(source: string, variable: string): EvalFunction {
  const expression = source.trim();
  if (!expression || expression.length > 200) {
    throw new Error("Enter a graph expression of 1-200 characters.");
  }
  const tree = parse(expression);
  if (!validateExpressionNode(tree, variable)) {
    throw new Error("Use numbers, the graph variable, arithmetic, and supported math functions only.");
  }
  return tree.compile();
}

function evaluate(expression: EvalFunction, variable: string, value: number): number {
  const result = expression.evaluate({ [variable]: value });
  if (typeof result !== "number" || !Number.isFinite(result)) {
    throw new Error("The expression produced a non-real value.");
  }
  return result;
}

export function createGraphElement(options: GraphOptions, center: Point, color: string): CanvasElement {
  const { type, expression, secondExpression, domainMin, domainMax, yMin, yMax } = options;
  if (![domainMin, domainMax, yMin, yMax].every(Number.isFinite) ||
      domainMin >= domainMax || yMin >= yMax ||
      domainMax - domainMin > 1e6 || yMax - yMin > 1e6) {
    throw new Error("Graph ranges must be finite, increasing, and smaller than 1,000,000 units.");
  }
  const variable = type === "cartesian" ? "x" : type === "polar" ? "theta" : "t";
  const first = compileExpression(expression, variable);
  const second = type === "parametric" ? compileExpression(secondExpression, variable) : undefined;
  const plotWidth = 520;
  const width = plotWidth + (options.showTable ? 180 : 0);
  const samples = [];
  const height = 360;
  const span = domainMax - domainMin;
  const xMin = type === "cartesian" ? domainMin : yMin;
  const xMax = type === "cartesian" ? domainMax : yMax;
  const paths: Array<Array<{ x: number; y: number }>> = [];
  let path: Array<{ x: number; y: number }> = [];

  for (let index = 0; index <= 500; index++) {
    const variableValue = domainMin + span * index / 500;
    try {
      let x: number;
      let y: number;
      if (type === "cartesian") {
        x = variableValue;
        y = evaluate(first, variable, variableValue);
      } else if (type === "parametric") {
        x = evaluate(first, variable, variableValue);
        if (!second) throw new Error("Enter both parametric expressions.");
        y = evaluate(second, variable, variableValue);
      } else {
        const radius = evaluate(first, variable, variableValue);
        x = radius * Math.cos(variableValue);
        y = radius * Math.sin(variableValue);
      }
      if (x < xMin - 10 * (xMax - xMin) || x > xMax + 10 * (xMax - xMin) ||
          y < yMin - 10 * (yMax - yMin) || y > yMax + 10 * (yMax - yMin)) {
        throw new Error("The sample is outside the plot range.");
      }
      if (options.showTable && index % 50 === 0) samples.push({variable:variableValue,x,y});
      const point = {
        x: plotWidth * (x - xMin) / (xMax - xMin),
        y: height * (yMax - y) / (yMax - yMin),
      };
      const last = path[path.length - 1];
      if (last && Math.abs(point.y - last.y) > height * 2) {
        paths.push(path);
        path = [];
      }
      path.push(point);
    } catch {
      // Discontinuities split a curve instead of connecting across an invalid sample.
      if (path.length) paths.push(path);
      path = [];
    }
  }
  if (path.length) paths.push(path);
  if (!paths.some(points => points.length > 1)) {
    throw new Error("This expression has no plottable values in the selected ranges.");
  }

  const extras=additionalPlots(options);
  return CanvasElementSchema.parse({
    ...extras,
    type: "graph",
    graphType: type,
    expression: expression.trim(),
    secondExpression: secondExpression.trim(),
    domainMin,
    domainMax,
    yMin,
    yMax,
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height,
    plotWidth,
    color,
    paths, samples,
  });
}

export function calculate(source:string,degrees:boolean){
  const clean=source.replaceAll("×","*").replaceAll("÷","/").replaceAll("π","pi").replaceAll("−","-");
  const compiled=compileExpression(clean,"");
  const result=compiled.evaluate(degrees?{
    sin:(n:number)=>Math.sin(n*Math.PI/180),cos:(n:number)=>Math.cos(n*Math.PI/180),
    tan:(n:number)=>Math.tan(n*Math.PI/180),asin:(n:number)=>Math.asin(n)*180/Math.PI,
    acos:(n:number)=>Math.acos(n)*180/Math.PI,atan:(n:number)=>Math.atan(n)*180/Math.PI
  }:{});
  if(typeof result!=="number"||!Number.isFinite(result))throw Error("No finite real result");
  return Number(result.toPrecision(12));
}

function additionalPlots(o:GraphOptions){
  const series=o.series?.trim()||"",pointTable=o.pointTable?.trim()||"";
  if(!series&&!pointTable)return {};
  const rows=series.split("\n").filter(s=>s.trim());
  const pairs=pointTable.split(/[;\n]/).filter(s=>s.trim());
  if(rows.length>6||pairs.length>200)throw Error("Use up to 6 curves and 200 points.");
  const xmin=o.type==="cartesian"?o.domainMin:o.yMin,xmax=o.type==="cartesian"?o.domainMax:o.yMax;
  const X=(x:number)=>(x-xmin)*520/(xmax-xmin),Y=(y:number)=>(o.yMax-y)*360/(o.yMax-o.yMin);
  const markers=pairs.map(row=>{
    const a=row.split(",").map(v=>v.trim()?Number(v):NaN);
    if(a.length!==2||!a.every(Number.isFinite))throw Error("Enter one x,y pair per row.");
    return {x:X(a[0]),y:Y(a[1])};
  });
  const curves=rows.map(row=>{
    const eq=row.split("=");
    if(eq.length>2)throw Error("Invalid equation");
    const fn=compileExpression(eq.length===1?"y-("+row+")":"("+eq[0]+")-("+eq[1]+")","xy");
    const n=96,segments:Point[][]=[];
    const sample=(i:number,j:number)=>{
      const x=xmin+(xmax-xmin)*i/n,y=o.yMin+(o.yMax-o.yMin)*j/n;
      let v:unknown;
      try{v=fn.evaluate({x,y});}catch{v=NaN;}
      return {x:X(x),y:Y(y),v:typeof v==="number"?v:NaN};
    };
    let prev=Array.from({length:n+1},(_,i)=>sample(i,0));
    for(let j=1;j<=n;j++){
      const next=prev.map((_,i)=>sample(i,j));
      for(let i=0;i<n;i++){
        const corners=[prev[i],prev[i+1],next[i+1],next[i]],hits:Point[]=[];
        corners.forEach((a,k)=>{
          const b=corners[(k+1)%4];
          if(!Number.isFinite(a.v)||!Number.isFinite(b.v)||(a.v<0)===(b.v<0))return;
          const t=a.v/(a.v-b.v);
          hits.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
        });
        while(hits.length>=2)segments.push(hits.splice(0,2));
      }
      prev=next;
    }
    if(!segments.length||segments.length>4000)throw Error("Curve outside range or too complex");
    return segments;
  });
  return {series,pointTable,markers,curves};
}
