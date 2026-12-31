/** 这几个字之间不许换行。只给正文用：标题里放了看不见的字符，别人就搜不到、也复制不对。 */
export const keep = (text) => [...text].map((char) => (char === ' ' ? '&nbsp;' : char)).join('&#8288;')
