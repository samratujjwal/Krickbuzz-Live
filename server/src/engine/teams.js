export const TEAM_POOL = [
  {
    code: "MUM",
    name: "Mumbai Meteors",
    players: ["Aarav Shah", "Rohan Verma", "Ishaan Rao", "Dev Patel", "Nikhil Menon", "Samar Iqbal", "Varun Nair", "Aditya Kulkarni", "Rahul Bhosale", "Kunal Desai", "Yash Thakur"]
  },
  {
    code: "DEL",
    name: "Delhi Dynamos",
    players: ["Kabir Singh", "Arjun Malhotra", "Reyansh Gupta", "Vihaan Sharma", "Ayaan Khan", "Dhruv Chauhan", "Shaurya Rana", "Lakshya Yadav", "Pranav Joshi", "Rudra Pratap", "Veer Saxena"]
  },
  {
    code: "BLR",
    name: "Bengaluru Bolts",
    players: ["Aarush Bhatt", "Keshav Reddy", "Manav Shetty", "Rohit Anand", "Sandeep Hegde", "Tarun Pillai", "Uday Kiran", "Varun Bhat", "Yashas Gowda", "Nikhil Rao", "Prithvi Nair"]
  },
  {
    code: "HYD",
    name: "Hyderabad Hawks",
    players: ["Faizan Ahmed", "Harsha Vardhan", "Imran Sheikh", "Karthik Reddy", "Mohammed Azhar", "Naveen Kumar", "Osman Ali", "Rahul Teja", "Salman Qureshi", "Vijay Varma", "Zaid Hussain"]
  },
  {
    code: "KOL",
    name: "Kolkata Comets",
    players: ["Aniket Banerjee", "Debjit Saha", "Gourav Das", "Indranil Bose", "Joydeep Sen", "Kaushik Pal", "Mainak Roy", "Nilanjan Ghosh", "Pritam Dutta", "Rajdeep Mondal", "Subham Chakraborty"]
  },
  {
    code: "JAI",
    name: "Jaipur Jaguars",
    players: ["Ajay Rathore", "Bhavesh Meena", "Chetan Sharma", "Deepak Bishnoi", "Gaurav Saini", "Hemant Pareek", "Jatin Jangid", "Lokesh Gurjar", "Mahendra Bhati", "Narendra Solanki", "Om Prakash Yadav"]
  }
];

export const TEAMS = [TEAM_POOL[0], TEAM_POOL[1]];

export const TEAM_BY_CODE = new Map(TEAM_POOL.map((team) => [team.code, team]));

export const FIXTURE_PAIRINGS = [
  ["MUM", "DEL"],
  ["BLR", "HYD"],
  ["KOL", "JAI"],
  ["MUM", "BLR"],
  ["DEL", "KOL"],
  ["HYD", "JAI"],
  ["MUM", "HYD"],
  ["DEL", "JAI"],
  ["BLR", "KOL"],
  ["MUM", "JAI"]
];
