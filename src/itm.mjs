// WGS84 -> EPSG:2039, ported from the MIT-licensed Parking Reporter Itm.kt.
const {sin,cos,tan,sqrt,atan2,PI,trunc} = Math;
const rad = value => value * PI / 180;
const A = 6378137, lat0 = rad(31.73439361111111), lon0 = rad(35.20451694444445);
const f = 1 / 298.257222101, e2 = f * (2 - f), e4 = e2 ** 2, e6 = e2 ** 3, ep2 = e2 / (1 - e2);
const fw = 1 / 298.257223563, ew = fw * (2 - fw);
const [rx, ry, rz] = [0.3132, 1.85274, -1.67299].map(sec => rad(sec / 3600));
const m = 1 / (1 - 5.4262e-6);
const arc = phi => A * ((1 - e2/4 - 3*e4/64 - 5*e6/256)*phi
  - (3*e2/8 + 3*e4/32 + 45*e6/1024)*sin(2*phi)
  + (15*e4/256 + 45*e6/1024)*sin(4*phi) - 35*e6/3072*sin(6*phi));

export function itm(latitude, longitude) {
  if (![latitude, longitude].every(Number.isFinite) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180)
    throw new RangeError('Invalid WGS84 coordinate.');
  const phi = rad(latitude), lambda = rad(longitude), s = sin(phi);
  const n0 = A / sqrt(1 - ew*s*s);
  const x = n0*cos(phi)*cos(lambda) - 23.772, y = n0*cos(phi)*sin(lambda) - 17.49;
  const z = n0*(1 - ew)*s - 17.859;
  const x2 = m*(x - rz*y + ry*z), y2 = m*(rz*x + y - rx*z), z2 = m*(-ry*x + rx*y + z);
  const p = sqrt(x2*x2 + y2*y2), d = atan2(y2, x2) - lon0;
  let lat = atan2(z2, p*(1 - e2));
  for (let i = 0; i < 10; i++) lat = atan2(z2 + e2*A / sqrt(1 - e2*sin(lat)**2)*sin(lat), p);
  const n = A/sqrt(1 - e2*sin(lat)**2), t = tan(lat)**2, c = ep2*cos(lat)**2, a = cos(lat)*d;
  return [trunc(219529.584 + 1.0000067*n*(a + (1 - t + c)*a**3/6 + (5 - 18*t + t*t + 72*c - 58*ep2)*a**5/120)),
    trunc(626907.39 + 1.0000067*(arc(lat) - arc(lat0) + n*tan(lat)*(a*a/2 +
      (5 - t + 9*c + 4*c*c)*a**4/24 + (61 - 58*t + t*t + 600*c - 330*ep2)*a**6/720)))];
}
