// Categorical palette for sub-mesh clusters (dark-theme safe), shared by the server page and the
// client ClusterMap. Lives outside the "use client" component so a server component can call it.
export const CLUSTER_COLORS = ["#4e9bf0", "#3f9e63", "#e0b43a", "#f04747", "#b98cff", "#2ec4c4", "#f08a3c", "#e46fb4", "#9ccc3c", "#8a8f98", "#c8a27a", "#6fd3a8"];
export const clusterColor = (i: number): string => CLUSTER_COLORS[i % CLUSTER_COLORS.length]!;
