package com.gojo.recipemealplanner.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.persistence.*;

@Entity
public class Recipe {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private String name;

    @Column(length = 500)
    private String nameHindi;

    private String dietPref;
    private String cuisine;
    private Integer prepTime;
    private String mealType;
    private Integer calories;
    private Integer servings;
    private String macros;

    @Column(length = 1500)
    private String imageUrl;

    @Column(length = 2500)
    private String ingredients;

    @Column(length = 2500)
    private String ingredientsHindi;

    @Column(length = 4000)
    private String instructions;

    @Column(length = 4000)
    private String instructionsHindi;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "user_id")
    @JsonIgnore
    private User user;

    public Recipe() {
    }

    public Recipe(String name, String nameHindi, String dietPref, String cuisine, Integer prepTime,
                  String mealType, Integer calories, String macros, String imageUrl,
                  String ingredients, String ingredientsHindi, String instructions, String instructionsHindi) {
        this.name = name;
        this.nameHindi = nameHindi;
        this.dietPref = dietPref;
        this.cuisine = cuisine;
        this.prepTime = prepTime;
        this.mealType = mealType;
        this.calories = calories;
        this.macros = macros;
        this.imageUrl = imageUrl;
        this.ingredients = ingredients;
        this.ingredientsHindi = ingredientsHindi;
        this.instructions = instructions;
        this.instructionsHindi = instructionsHindi;
    }

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public String getNameHindi() {
        return nameHindi;
    }

    public void setNameHindi(String nameHindi) {
        this.nameHindi = nameHindi;
    }

    public String getDietPref() {
        return dietPref;
    }

    public void setDietPref(String dietPref) {
        this.dietPref = dietPref;
    }

    public String getCuisine() {
        return cuisine;
    }

    public void setCuisine(String cuisine) {
        this.cuisine = cuisine;
    }

    public Integer getPrepTime() {
        return prepTime;
    }

    public void setPrepTime(Integer prepTime) {
        this.prepTime = prepTime;
    }

    public String getMealType() {
        return mealType;
    }

    public void setMealType(String mealType) {
        this.mealType = mealType;
    }

    public Integer getCalories() {
        return calories;
    }

    public void setCalories(Integer calories) {
        this.calories = calories;
    }

    public Integer getServings() {
        return servings;
    }

    public void setServings(Integer servings) {
        this.servings = servings;
    }

    public String getMacros() {
        return macros;
    }

    public void setMacros(String macros) {
        this.macros = macros;
    }

    public String getImageUrl() {
        return imageUrl;
    }

    public void setImageUrl(String imageUrl) {
        this.imageUrl = imageUrl;
    }

    public String getIngredients() {
        return ingredients;
    }

    public void setIngredients(String ingredients) {
        this.ingredients = ingredients;
    }

    public String getIngredientsHindi() {
        return ingredientsHindi;
    }

    public void setIngredientsHindi(String ingredientsHindi) {
        this.ingredientsHindi = ingredientsHindi;
    }

    public String getInstructions() {
        return instructions;
    }

    public void setInstructions(String instructions) {
        this.instructions = instructions;
    }

    public String getInstructionsHindi() {
        return instructionsHindi;
    }

    public void setInstructionsHindi(String instructionsHindi) {
        this.instructionsHindi = instructionsHindi;
    }

    public User getUser() {
        return user;
    }

    public void setUser(User user) {
        this.user = user;
    }

    @JsonProperty("isCustom")
    public boolean isCustom() {
        return this.user != null;
    }
}
