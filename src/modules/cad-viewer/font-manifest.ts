/**
 * The faces the viewer ships, in one place.
 *
 * Core families load with the app so a drawing never falls back to a browser
 * default; the rest load the first time a style or the font picker asks for them.
 * Each family lists the CAD and Windows names it stands in for and the licence
 * text that ships beside it. Kept as TypeScript rather than JSON because the
 * module tests compile single files with tsc, which does not resolve JSON.
 */
import type { FontManifest } from "./font-catalogue-types";

export const FONT_MANIFEST_DATA: FontManifest = {
  "version": 1,
  "note": "Every face the viewer draws text with. Core faces load with the app so a drawing never falls back to a browser default; the rest load the first time a style or the font picker asks for them. Each family lists the CAD and Windows names it stands in for, and the licence file that ships beside it.",
  "core": [
    "Arimo",
    "Carlito",
    "Tinos",
    "Cousine"
  ],
  "families": [
    {
      "family": "Arimo",
      "kind": "sans",
      "tier": "core",
      "licence": "OFL 1.1",
      "licenceFile": "core/arimo-OFL.txt",
      "metricCompatible": "Arial",
      "substitutes": [
        "Arial",
        "Arial Narrow",
        "Helvetica",
        "Helvetica Neue",
        "Liberation Sans",
        "Swiss721 BT",
        "arial.ttf",
        "arialn.ttf"
      ],
      "faces": [
        {
          "file": "core/arimo-400.woff2",
          "weight": 400,
          "style": "normal"
        },
        {
          "file": "core/arimo-400i.woff2",
          "weight": 400,
          "style": "italic"
        },
        {
          "file": "core/arimo-700.woff2",
          "weight": 700,
          "style": "normal"
        },
        {
          "file": "core/arimo-700i.woff2",
          "weight": 700,
          "style": "italic"
        }
      ]
    },
    {
      "family": "Carlito",
      "kind": "sans",
      "tier": "core",
      "licence": "OFL 1.1",
      "licenceFile": "core/carlito-OFL.txt",
      "metricCompatible": "Calibri",
      "substitutes": [
        "Calibri",
        "Calibri Light",
        "Liberation Sans Narrow",
        "calibri.ttf",
        "calibrib.ttf"
      ],
      "faces": [
        {
          "file": "core/carlito-400.woff2",
          "weight": 400,
          "style": "normal"
        },
        {
          "file": "core/carlito-400i.woff2",
          "weight": 400,
          "style": "italic"
        },
        {
          "file": "core/carlito-700.woff2",
          "weight": 700,
          "style": "normal"
        }
      ]
    },
    {
      "family": "Tinos",
      "kind": "serif",
      "tier": "core",
      "licence": "OFL 1.1",
      "licenceFile": "core/tinos-OFL.txt",
      "metricCompatible": "Times New Roman",
      "substitutes": [
        "Times New Roman",
        "Times",
        "Liberation Serif",
        "TimesNewRomanPSMT",
        "times.ttf",
        "timesbd.ttf"
      ],
      "faces": [
        {
          "file": "core/tinos-400.woff2",
          "weight": 400,
          "style": "normal"
        },
        {
          "file": "core/tinos-400i.woff2",
          "weight": 400,
          "style": "italic"
        },
        {
          "file": "core/tinos-700.woff2",
          "weight": 700,
          "style": "normal"
        }
      ]
    },
    {
      "family": "Open Sans",
      "kind": "sans",
      "tier": "on-demand",
      "licence": "OFL 1.1",
      "licenceFile": "extra/opensans-OFL.txt",
      "closestTo": ["Segoe UI", "Tahoma", "Trebuchet MS"],
      "substitutes": ["Segoe UI", "segoeui.ttf", "Tahoma", "tahoma.ttf", "Trebuchet MS", "trebuc.ttf"],
      "faces": [
        { "file": "extra/opensans-400.woff2", "weight": 400, "style": "normal" },
        { "file": "extra/opensans-400i.woff2", "weight": 400, "style": "italic" },
        { "file": "extra/opensans-700.woff2", "weight": 700, "style": "normal" }
      ]
    },
    {
      "family": "Noto Sans",
      "kind": "sans",
      "tier": "on-demand",
      "licence": "OFL 1.1",
      "licenceFile": "extra/notosans-OFL.txt",
      "closestTo": ["Verdana"],
      "substitutes": ["Verdana", "verdana.ttf"],
      "faces": [
        { "file": "extra/notosans-400.woff2", "weight": 400, "style": "normal" },
        { "file": "extra/notosans-700.woff2", "weight": 700, "style": "normal" }
      ]
    },
    {
      "family": "Questrial",
      "kind": "sans",
      "tier": "on-demand",
      "licence": "OFL 1.1",
      "licenceFile": "extra/questrial-OFL.txt",
      "closestTo": ["Century Gothic"],
      "substitutes": ["Century Gothic", "gothic.ttf"],
      "faces": [
        { "file": "extra/questrial-400.woff2", "weight": 400, "style": "normal" }
      ]
    },
    {
      "family": "Gelasio",
      "kind": "serif",
      "tier": "on-demand",
      "licence": "OFL 1.1",
      "licenceFile": "extra/gelasio-OFL.txt",
      "metricCompatible": "Georgia",
      "substitutes": ["Georgia", "georgia.ttf", "Gelasio"],
      "faces": [
        { "file": "extra/gelasio-400.woff2", "weight": 400, "style": "normal" },
        { "file": "extra/gelasio-400i.woff2", "weight": 400, "style": "italic" },
        { "file": "extra/gelasio-700.woff2", "weight": 700, "style": "normal" }
      ]
    },
    {
      "family": "Caladea",
      "kind": "serif",
      "tier": "on-demand",
      "licence": "OFL 1.1",
      "licenceFile": "extra/caladea-OFL.txt",
      "metricCompatible": "Cambria",
      "substitutes": ["Cambria", "cambria.ttc", "Caladea"],
      "faces": [
        { "file": "extra/caladea-400.woff2", "weight": 400, "style": "normal" },
        { "file": "extra/caladea-400i.woff2", "weight": 400, "style": "italic" },
        { "file": "extra/caladea-700.woff2", "weight": 700, "style": "normal" }
      ]
    },
    {
      "family": "Cousine",
      "kind": "mono",
      "tier": "core",
      "licence": "OFL 1.1",
      "licenceFile": "core/cousine-OFL.txt",
      "metricCompatible": "Courier New",
      "substitutes": [
        "Courier New",
        "Courier",
        "Liberation Mono",
        "Consolas",
        "Lucida Console",
        "cour.ttf",
        "consola.ttf",
        "lucon.ttf"
      ],
      "faces": [
        {
          "file": "core/cousine-400.woff2",
          "weight": 400,
          "style": "normal"
        },
        {
          "file": "core/cousine-400i.woff2",
          "weight": 400,
          "style": "italic"
        },
        {
          "file": "core/cousine-700.woff2",
          "weight": 700,
          "style": "normal"
        }
      ]
    }
  ]
};
