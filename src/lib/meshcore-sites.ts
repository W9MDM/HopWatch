// Candidate tower sites for a possible MeshCore backbone across the northern third of
// Indiana. This is exploratory content for the hidden /mesh-core-maybe page only: the points
// are proposed locations, not live nodes, and nothing here is wired to ingest, the DB, or any
// analytic. If the backbone graduates from "maybe" to real, these move into a provenance table
// (Rule 8), not this file.

export interface MeshCoreSite {
  id: number;
  city: string;
  county: string;
  lat: number;
  lon: number;
}

export const MESHCORE_SITES: MeshCoreSite[] = [
  { id: 1, city: "Crown Point", county: "Lake", lat: 41.417, lon: -87.3653 },
  { id: 2, city: "Wheatfield", county: "Jasper", lat: 41.2056, lon: -87.0431 },
  { id: 3, city: "Valparaiso", county: "Porter", lat: 41.4731, lon: -87.0611 },
  { id: 4, city: "La Porte", county: "La Porte", lat: 41.6045, lon: -86.7136 },
  { id: 5, city: "South Bend", county: "St. Joseph", lat: 41.6764, lon: -86.252 },
  { id: 6, city: "Plymouth", county: "Marshall", lat: 41.3467, lon: -86.3114 },
  { id: 7, city: "Monticello", county: "White", lat: 40.7459, lon: -86.7644 },
  { id: 8, city: "Goodland", county: "Newton", lat: 40.7634, lon: -87.4042 },
  { id: 9, city: "Angola", county: "Steuben", lat: 41.6373, lon: -84.9978 },
  { id: 10, city: "Goshen", county: "Elkhart", lat: 41.5828, lon: -85.8344 },
  { id: 11, city: "Fort Wayne", county: "Allen", lat: 41.0793, lon: -85.1394 },
  { id: 12, city: "Warsaw", county: "Kosciusko", lat: 41.2381, lon: -85.8533 },
  { id: 13, city: "Logansport", county: "Cass", lat: 40.7556, lon: -86.3572 },
  { id: 14, city: "Peru", county: "Miami", lat: 40.7514, lon: -86.0678 },
  { id: 15, city: "Urbana", county: "Wabash", lat: 40.8989, lon: -85.8761 },
  { id: 16, city: "Rochester", county: "Fulton", lat: 41.0748, lon: -86.2089 },
  { id: 17, city: "Albion", county: "Noble", lat: 41.3967, lon: -85.4214 },
  { id: 18, city: "LaGrange", county: "Lagrange", lat: 41.6384, lon: -85.4142 },
  { id: 19, city: "Columbia City", county: "Whitley", lat: 41.1559, lon: -85.4869 },
  { id: 20, city: "Decatur", county: "Adams", lat: 40.8359, lon: -84.9286 },
  { id: 21, city: "Thayer", county: "Jasper", lat: 41.1306, lon: -87.3917 },
  { id: 22, city: "East Chicago", county: "Lake", lat: 41.6384, lon: -87.4539 },
  { id: 23, city: "Chase", county: "Benton", lat: 40.6125, lon: -87.3117 },
  { id: 24, city: "Michigan City", county: "La Porte", lat: 41.7075, lon: -86.895 },
  { id: 25, city: "Gary", county: "Lake", lat: 41.5934, lon: -87.3464 },
  { id: 26, city: "Auburn", county: "DeKalb", lat: 41.3659, lon: -85.0553 },
  { id: 27, city: "Bass Lake", county: "Starke", lat: 41.3117, lon: -86.5892 },
  { id: 28, city: "Bristol", county: "Elkhart", lat: 41.722, lon: -85.8203 },
  { id: 29, city: "Michigan City Generating Plant", county: "La Porte", lat: 41.725, lon: -86.903 },
  { id: 30, city: "North Webster", county: "Kosciusko", lat: 41.3259, lon: -85.705 },
  { id: 31, city: "Kokomo", county: "Howard", lat: 40.4864, lon: -86.1336 },
  { id: 32, city: "Oakdale Dam", county: "Carroll", lat: 40.6381, lon: -86.6719 },
  { id: 33, city: "Kendallville", county: "Noble", lat: 41.4428, lon: -85.2636 },
];
