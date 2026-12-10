/**
 * Regression Service (weather/climate mathematical trend utilities):
 * - Simple Linear Regression (OLS)
 * - Multiple Linear Regression (OLS via Gauss-Jordan normal equations)
 */
const { isNum } = require('./numericalMethodsService');

function simpleLinearRegression(xArr, yArr, labels = null) {
  if (!Array.isArray(xArr) || !Array.isArray(yArr) || xArr.length !== yArr.length) {
    return { available: false, reason: 'Predictor and target arrays must have equal length.' };
  }

  const pts = [];
  let missingCount = 0;
  for (let i = 0; i < xArr.length; i++) {
    if (isNum(xArr[i]) && isNum(yArr[i])) {
      pts.push({
        x: xArr[i],
        y: yArr[i],
        label: labels && labels[i] !== undefined ? labels[i] : String(xArr[i])
      });
    } else {
      missingCount++;
    }
  }

  const n = pts.length;
  if (n < 3) {
    return {
      available: false,
      reason: `Insufficient aligned observations for linear regression (n=${n}, minimum 3 required).`,
      n,
      missingCount
    };
  }

  const meanX = pts.reduce((s, p) => s + p.x, 0) / n;
  const meanY = pts.reduce((s, p) => s + p.y, 0) / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of pts) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx === 0) {
    return {
      available: false,
      reason: 'Zero variance in independent variable x; regression slope is undefined.',
      n,
      missingCount
    };
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  let absErr = 0;
  const fittedPoints = pts.map(p => {
    const fitted = slope * p.x + intercept;
    const residual = p.y - fitted;
    ssRes += residual * residual;
    absErr += Math.abs(residual);
    return {
      label: p.label,
      x: p.x,
      actual: Number(p.y.toFixed(4)),
      fitted: Number(fitted.toFixed(4)),
      residual: Number(residual.toFixed(4))
    };
  });

  const rSquared = syy === 0 ? 0 : Math.max(0, Math.min(1, 1 - ssRes / syy));
  const adjustedRSquared = n > 2 ? 1 - ((1 - rSquared) * (n - 1)) / (n - 2) : null;
  const rmse = Math.sqrt(ssRes / n);
  const mae = absErr / n;
  const sign = intercept >= 0 ? '+' : '-';

  return {
    available: true,
    n,
    missingCount,
    slope: Number(slope.toFixed(6)),
    intercept: Number(intercept.toFixed(6)),
    equation: `y = ${slope.toFixed(4)}x ${sign} ${Math.abs(intercept).toFixed(4)}`,
    rSquared: Number(rSquared.toFixed(4)),
    adjustedRSquared: adjustedRSquared !== null ? Number(adjustedRSquared.toFixed(4)) : null,
    rmse: Number(rmse.toFixed(4)),
    mae: Number(mae.toFixed(4)),
    points: fittedPoints
  };
}

function invertMatrix(matrix) {
  const m = matrix.length;
  const aug = matrix.map((row, i) => [
    ...row.map(Number),
    ...Array.from({ length: m }, (_, j) => (i === j ? 1 : 0))
  ]);

  for (let col = 0; col < m; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < m; r++) {
      if (Math.abs(aug[r][col]) > maxVal) {
        maxVal = Math.abs(aug[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const pivot = aug[col][col];
    for (let j = 0; j < 2 * m; j++) aug[col][j] /= pivot;
    for (let r = 0; r < m; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let j = 0; j < 2 * m; j++) aug[r][j] -= factor * aug[col][j];
    }
  }
  return aug.map(row => row.slice(m));
}

function multipleLinearRegression(rows, featureNames, targetName, labelField = null) {
  if (!Array.isArray(rows) || !Array.isArray(featureNames) || !featureNames.length) {
    return { available: false, reason: 'Invalid inputs for multiple linear regression.' };
  }

  const validRows = [];
  let missingRows = 0;
  for (const row of rows) {
    const ok = row && isNum(row[targetName]) && featureNames.every(f => isNum(row[f]));
    if (ok) validRows.push(row);
    else missingRows++;
  }

  const n = validRows.length;
  const k = featureNames.length;
  if (n < k + 3) {
    return {
      available: false,
      reason: `Insufficient complete aligned rows (n=${n}, need at least ${k + 3} for ${k} predictors).`,
      n,
      missingRows
    };
  }

  const X = validRows.map(r => [1, ...featureNames.map(f => r[f])]);
  const y = validRows.map(r => r[targetName]);
  const p = k + 1;

  const XtX = Array.from({ length: p }, () => Array(p).fill(0));
  const Xty = Array(p).fill(0);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < p; a++) {
      Xty[a] += X[i][a] * y[i];
      for (let b = 0; b < p; b++) XtX[a][b] += X[i][a] * X[i][b];
    }
  }

  const XtXInv = invertMatrix(XtX);
  if (!XtXInv) {
    return { available: false, reason: 'Design matrix is singular or predictors are perfectly collinear.', n, missingRows };
  }

  const beta = Array(p).fill(0);
  for (let a = 0; a < p; a++) {
    for (let b = 0; b < p; b++) beta[a] += XtXInv[a][b] * Xty[b];
  }

  const meanY = y.reduce((s, v) => s + v, 0) / n;
  let ssTot = 0;
  let ssRes = 0;
  let absErr = 0;
  const predictions = validRows.map((row, i) => {
    const fitted = X[i].reduce((s, val, idx) => s + val * beta[idx], 0);
    const residual = y[i] - fitted;
    ssTot += (y[i] - meanY) ** 2;
    ssRes += residual * residual;
    absErr += Math.abs(residual);
    return {
      label: labelField && row[labelField] !== undefined ? String(row[labelField]) : `Row ${i + 1}`,
      actual: Number(y[i].toFixed(3)),
      fitted: Number(fitted.toFixed(3)),
      residual: Number(residual.toFixed(3))
    };
  });

  const dfRes = n - p;
  const sigma2 = dfRes > 0 ? ssRes / dfRes : 0;
  const stdErrors = beta.map((_, idx) => Number(Math.sqrt(Math.max(0, sigma2 * XtXInv[idx][idx])).toFixed(4)));
  const rSquared = ssTot === 0 ? 0 : Math.max(0, Math.min(1, 1 - ssRes / ssTot));
  const adjustedRSquared = dfRes > 0 ? 1 - ((1 - rSquared) * (n - 1)) / dfRes : null;

  const coefficients = featureNames.map((name, idx) => ({
    feature: name,
    coefficient: Number(beta[idx + 1].toFixed(6)),
    standardError: stdErrors[idx + 1],
    tStatistic: stdErrors[idx + 1] > 0 ? Number((beta[idx + 1] / stdErrors[idx + 1]).toFixed(3)) : null
  }));

  return {
    available: true,
    n,
    missingRows,
    predictors: featureNames,
    target: targetName,
    intercept: Number(beta[0].toFixed(6)),
    coefficients,
    rSquared: Number(rSquared.toFixed(4)),
    adjustedRSquared: adjustedRSquared !== null ? Number(adjustedRSquared.toFixed(4)) : null,
    rmse: Number(Math.sqrt(ssRes / n).toFixed(4)),
    mae: Number((absErr / n).toFixed(4)),
    predictions
  };
}

module.exports = { simpleLinearRegression, multipleLinearRegression };
