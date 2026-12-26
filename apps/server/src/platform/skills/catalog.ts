import {dump} from 'js-yaml';
const read_skill={
  "purpose": "Read skill instructions, reference files, templates, or script source.",
  "usage": [
    "When a listed skill matches the task, read SKILL.md at its location unless its instructions are already in context.",
    "To read a file, append its listed relative path to the skill's root. Request only the files you need.",
    "Reading a script never runs it."
  ],
  "returns": [
    "The JSON response lists items in request order. Reading SKILL.md returns content, root, files, and scripts.",
    "Text files include content. Binary assets return metadata only.",
    "Skip items marked unavailable. If a batch is too_large, request fewer files at a time."
  ]
};
const read_skillParams={
  "type": "object",
  "properties": {
    "paths": {
      "type": "array",
      "description": "An ordered list of 1 to 16 full, case-sensitive virtual paths. Use a skill location or join root with a listed relative path. Do not use URLs, wildcards, or parent directory traversal.",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "minItems": 1,
      "maxItems": 16
    }
  },
  "required": [
    "paths"
  ],
  "additionalProperties": false
} as const;
const run_skill_script={
  "purpose": "Run one script supplied by a skill for calculation, conversion, or validation.",
  "usage": [
    "Follow the skill instructions for the input fields and the meaning of the result.",
    "Append a path from scripts to the skill's root. You can run the script without reading its source first.",
    "Supply data only. Never submit code to execute, shell commands, or local file paths."
  ],
  "limits": "Scripts can read their own skill resources in isolation. They cannot access the network or change world state.",
  "returns": [
    "A status of ok means the script ran. Check the result field for validation errors before reporting success.",
    "Skip an unavailable script. For too_large, reduce the input or requested output."
  ]
};
const run_skill_scriptParams={
  "type": "object",
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "description": "The full, case-sensitive virtual path of an available skill script."
    },
    "input": {
      "type": "object",
      "description": "A JSON object with the fields defined by the skill. Pass {} if the script takes no input.",
      "additionalProperties": true
    }
  },
  "required": [
    "path",
    "input"
  ],
  "additionalProperties": false
} as const;
export function catalog(available_skills:{name:string;description:string;location:string}[],available_scripts:string[]){
  const yaml=(value:object)=>dump(value,{lineWidth:-1,noRefs:true});
  const readUsage=[...read_skill.usage],runUsage=[...run_skill_script.usage];
  if(!available_skills.length)readUsage[0]='Use the skill instructions and file lists already supplied in context.';
  if(available_scripts.length)runUsage[1]='Copy the full virtual path of a script from available_scripts.';
  return {
    read:{name:'read_skill',parameters:read_skillParams,
      description:yaml({...read_skill,usage:readUsage,...available_skills.length&&{available_skills}})},
    run:{name:'run_skill_script',parameters:run_skill_scriptParams,
      description:yaml({...run_skill_script,usage:runUsage,...available_scripts.length&&{available_scripts}})}
  };
}
