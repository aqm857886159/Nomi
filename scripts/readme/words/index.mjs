// 各种语言的字，一种一个文件；段落的先后和样子只在 ../build.mjs 里有一份。
// 加一种语言：照 en.mjs 写一份，在这里加一行；格子少写一格，生成时就报错。
// 换行都断在半句上：放不下的地方，用不断行的空格（中日文用 keep()）把后半句整个挪下去。
// 封面、护手霜那一条和片子格子里的字压在图上，改字要重出图。封面上「只重拍那一镜」在真软件里走过：重出一镜，片子里换掉的只有那一镜。
// 别的七种语言用英文的图和片子。
import de from './de.mjs'
import en from './en.mjs'
import es from './es.mjs'
import fr from './fr.mjs'
import ja from './ja.mjs'
import ko from './ko.mjs'
import ptBR from './pt-BR.mjs'
import tr from './tr.mjs'
import zh from './zh.mjs'

/** 语言那一行照这个次序排，中英在最前。 */
export const readmeWords = { en, zh, ja, ko, es, fr, de, 'pt-BR': ptBR, tr }
