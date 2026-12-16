# UCC reading presets

The panel uses the UnCommon Core Reader Engine at [8bcffe6](https://github.com/alanism/UCC-Reader-Engine-Windows/commit/8bcffe6eb5652b793d2341b74280861a0cfcc706). [learningConstants.ts](https://github.com/alanism/UCC-Reader-Engine-Windows/blob/8bcffe6eb5652b793d2341b74280861a0cfcc706/apps/readest-app/src/services/ai/learningConstants.ts) supplies all eight persona objects, the three explanation instructions and the five focus instructions. The local [presets module](../extension/presets.js) preserves these values and adapts the base prompt from a book to a browser page. The upstream [license](../extension/UCC-LICENSE.txt) accompanies the bundle.

| Control | Options |
| --- | --- |
| Lens | Fun Science Guy, Contrarian, Philosopher, Journalist, Study Buddy, Therapist, ELA Editor, Mathematician |
| Level | 5th Grader, 8th Grader, MBA |
| Use case | Expert, Executive, Storyteller, Educator, Reels |

The defaults match [LearningToolsPanel.tsx](https://github.com/alanism/UCC-Reader-Engine-Windows/blob/8bcffe6eb5652b793d2341b74280861a0cfcc706/apps/readest-app/src/app/reader/components/learning/LearningToolsPanel.tsx#L342-L346) and [constants.ts](https://github.com/alanism/UCC-Reader-Engine-Windows/blob/8bcffe6eb5652b793d2341b74280861a0cfcc706/apps/readest-app/src/services/ai/constants.ts#L165). Changes persist in this browser profile. Select a lens, level and use case, then analyze the full page or type your own question. Turn off UCC presets for plain answers from the selected model.

The native host validates the three IDs and builds the instruction in the order used by [buildAnalysisInstruction](https://github.com/alanism/UCC-Reader-Engine-Windows/blob/8bcffe6eb5652b793d2341b74280861a0cfcc706/apps/readest-app/src/services/ai/learningService.ts#L746-L779). The title, URL and page text travel in a separate user message as untrusted data. They never supply system instructions.
