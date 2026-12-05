// P2-86 2027 신년운세 허브: 출생 연도 → 그해 띠 쪽으로 이동. 입춘(2월 3~5일 무렵) 전 1~2월생은 앞 해 띠일 수 있어 안내 한 줄을 바꿔 보여 줌
(function () {
  var f = document.getElementById("f27-find");
  if (!f) return;
  var keys = f.dataset.keys.split(","), names = f.dataset.names.split(","), base = f.dataset.base;
  var sel = f.querySelector("select"), note = document.querySelector(".f27-note");
  var idx = function (y) { return (((y - 4) % 12) + 12) % 12; };
  sel.addEventListener("change", function () {
    var y = +sel.value;
    if (!y || !note) return;
    var p = idx(y - 1);
    note.textContent = "";
    note.append(y + "년 1월~2월 초(입춘 전)에 태어났다면 앞 해 띠인 ");
    var a = document.createElement("a"); a.href = base + keys[p] + "/"; a.textContent = names[p] + " 운세";
    note.append(a, "를 보세요.");
  });
  f.addEventListener("submit", function (e) {
    e.preventDefault();
    var y = +sel.value;
    if (!y) { sel.focus(); return; }
    location.href = base + keys[idx(y)] + "/";
  });
})();
