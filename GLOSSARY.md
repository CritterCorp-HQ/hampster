# Glossary

Terms of Hampster's domain. Use them in code, docs, work items and UI texts; avoid the synonyms
listed. German UI words in parentheses.

| Term                        | Meaning                                                                                                                                                                                     | Avoid                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **Collection** (Sammlung)   | The workspace: everything a household owns, wishes for and sells. Code: `workspace` ([ADR 0100](docs/adr/0100-collection-is-the-workspace.md)).                                             | library, archive                   |
| **Edition** (Ausgabe)       | What has a barcode and metadata: one edition of a book, one release of a film or record. Code: `editions` ([ADR 0103](docs/adr/0103-editions-and-copies.md)).                               | item, release, title               |
| **Candidate** (Treffer)     | One release a lookup found for a code. Equal ones are merged; if several remain, a person picks one ([ADR 0107](docs/adr/0107-routing-by-code-and-type-candidates-instead-of-guessing.md)). | match, result                      |
| **Copy** (Exemplar)         | A physical piece of an edition in the collection, with condition and purchase. Code: `copies`.                                                                                              | item, instance                     |
| **Media** (Medien)          | What the collection's list shows: its editions with their copies.                                                                                                                           | items, articles                    |
| **Media type** (Medientyp)  | Book (Buch), Film, Music (Musik), Other (Sonstiges); fixed in code, physical media only.                                                                                                    | category                           |
| **Condition** (Zustand)     | One grade per copy on a general scale: New, Like new, Very good, Good, Acceptable, Poor. Packaging and content are not graded separately; not the Goldmine scale.                           | grading                            |
| **Set** (Kollektion)        | A group of related media inside a collection, such as "Discworld novels" or "Mad Max" (R8).                                                                                                 | collection, series (for the group) |
| **Wishlist** (Wunschliste)  | Things the household would like to have (R4): editions with a wish, no copy yet ([ADR 0110](docs/adr/0110-wishes-as-editions-with-a-wish-row.md)).                                          | wantlist                           |
| **Showcase** (Schaufenster) | A public page without sign-in that shows what is for sale, with asking price and condition (R6).                                                                                            | shop, store                        |
