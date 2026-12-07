// The format's code tables, written out here rather than copied from the aircraft's database.
export const navaidtypes = [[1, 'VOR'], [2, 'VORTAC'], [3, 'TACAN'], [4, 'VOR-DME'], [5, 'NDB'], [7, 'NDB-DME'], [8, 'ILS-DME'], [9, 'DME (EXCLUDING ILS-DME)']]
    .map(([Type, Desc]) => ({ Type, Desc }));

// Only the codes this build emits (see SURFACE in format.mjs).
export const surfacetypes = [['ASP', 'HARD SURFACE: ASPHALT, CONCRETE, BITUMEN, TARMAC, BRICK OR MACADAM.'], ['GRE', 'SOFT SURFACE: GRASS, EARTH, GRAVEL, SAND, SNOW OR ICE.'],
    ['U', 'UNKNOWN.'], ['WAT', 'WATER.']].map(([SurfaceType, Description]) => ({ SurfaceType, Description }));

// ARINC 424 path terminators.
export const trmlegtypes = [['AF', 'DME arc to a fix'], ['CA', 'Course to an altitude'], ['CD', 'Course to a DME distance'], ['CF', 'Course to a fix'],
    ['CI', 'Course to an intercept'], ['CR', 'Course to a radial'], ['DF', 'Direct to a fix'], ['FA', 'From a fix to an altitude'], ['FC', 'From a fix, a course for a distance'],
    ['FD', 'From a fix to a DME distance'], ['FM', 'From a fix to a manual termination'], ['HA', 'Hold to an altitude'], ['HF', 'Hold, one circuit, to a fix'],
    ['HM', 'Hold to a manual termination'], ['IF', 'Initial fix'], ['PI', 'Procedure turn'], ['RF', 'Constant radius arc to a fix'], ['TF', 'Track to a fix'],
    ['VA', 'Heading to an altitude'], ['VD', 'Heading to a DME distance'], ['VI', 'Heading to an intercept'], ['VM', 'Heading to a manual termination'], ['VR', 'Heading to a radial']]
    .map(([Code, Description]) => ({ Code, Description }));
