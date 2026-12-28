export * from './engine/model.js';
export * from './engine/parse.js';
export * from './engine/serialize.js';
export * from './engine/profile.js';
export { applyOperation, operationName } from './engine/operations.js';
export * from './engine/recipe.js';
export const exampleCSV = `customer_id,name,email,city,order_total\n1001,  Maya Das  ,maya@example.com,Kochi,1250\n1002,Arun Kumar,arun@example.com,Bengaluru,890\n1003,PRIYA NAIR,priya@example.com,Kochi,\n1004,  Neha Rao,neha@example.com,Chennai,2100\n1002,Arun Kumar,arun@example.com,Bengaluru,890\n1005,Ravi Menon,,Mumbai,1550\n1006,liya thomas,liya@example.com,kochi,720\n1007,Sara Ali,sara@example.com,Delhi,\n1008,  Dev Shah  ,dev@example.com,Mumbai,450\n1009,Anjali Nair,anjali@example.com,Delhi,1780\n`;
export * from './engine/forensics.js';
